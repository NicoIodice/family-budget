// What a member lives on: a job, green receipts or nothing, with what is received from each one.
import { api } from '../api.js';
import { budgetMonth, sum } from '../budget.js';
import { h } from '../dom.js';
import { formatMoney, t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { LONE_OCCUPATIONS, OCCUPATIONS, mainOccupation, missingRevenue, salaryLines } from '../work.js';
import { dateText } from './charges.js';
import { checkbox, checked, field, iconButton, itemForm, markSent, options, section, todo } from './forms.js';
import { incomePart, receiptsPart } from './incomes.js';
import { savedMessage } from './messages.js';
import { markMissing } from './missing.js';
import { openPopup } from './popup.js';
import { readSalary, salaryFields, salaryPart } from './salary.js';
import { vacationPart } from './vacations.js';

const missingOf = (member, { state, now }) => (member.endedOn ? null : missingRevenue(member, state.household, budgetMonth(dateText(now))));

/** What a member lives on, to choose. A job and green receipts can be together, and the others are alone. */
function occupationFields(member, onchange) {
  const boxes = OCCUPATIONS.map((value) => checkbox(t(`occupations.${value}`), { name: 'occupations', value, checked: Boolean(member?.occupations.includes(value)), onchange: ({ target }) => {
    const isLone = LONE_OCCUPATIONS.includes(value);
    for (const other of box.querySelectorAll('input')) {
      if (target.checked && other !== target && (isLone || LONE_OCCUPATIONS.includes(other.value))) other.checked = false;
    }
    update();
  } }));
  const main = h('p', { class: 'muted full', role: 'status' });
  const box = h('fieldset', { class: 'choices full' }, h('legend', {}, t('livesOn')), boxes);
  const chosen = () => [...box.querySelectorAll('input:checked')].map(({ value }) => value);
  const update = () => {
    const occupations = chosen();
    main.textContent = occupations.length > 1 ? t('mainOccupation', { name: t(`occupations.${mainOccupation({ occupations })}`) }) : '';
    main.hidden = !main.textContent;
    onchange?.(occupations);
  };
  const registered = member?.socialSecurity;
  const fields = [box, main, field(t('socialSecurity'), h('select', { name: 'socialSecurity' }, h('option', { value: '' }, t('notDefined')),
    options(['yes', 'no'], registered === true ? 'yes' : registered === false ? 'no' : null, (value) => t(`yesNo.${value}`))))];
  return { fields, update };
}
const readOccupations = (form) => ({ occupations: checked(form, 'occupations'), socialSecurity: { yes: true, no: false }[form.elements.socialSecurity.value] ?? null });

/**
 * What a member lives on, as a part of their form. A new one can have the salary at once. It can be left for later, and
 * then a notice says that nothing of this member goes to the overview.
 */
export function workFields(member, context) {
  const notice = h('div', { class: 'full', role: 'status' });
  const salary = h('fieldset', { class: 'cards' }, !member && salaryFields(null, null, context, { required: false }));
  const update = (occupations) => {
    const isEmployee = occupations.includes('employee');
    salary.hidden = Boolean(member) || !isEmployee;
    salary.disabled = salary.hidden;
    const isFreelancer = occupations.includes('freelancer') && !(member && context.state.household.incomes.some(({ memberId, kind }) => memberId === member.id && kind === 'freelance'));
    const key = !occupations.length ? 'workMissing' : isEmployee && !member && !salary.querySelector('[name="base"]').value.trim() ? 'salaryMissing' : isFreelancer ? 'receiptsLater' : null;
    notice.replaceChildren(...(key ? [todo(t(key), { detail: t('untilThen') })] : []));
    notice.hidden = !key;
    const popup = notice.closest('dialog');
    if (popup) markMissing(popup);
  };
  const { fields, update: start } = occupationFields(member, update);
  salary.addEventListener('input', start);
  start();
  return {
    fields: [section(t('work'), [notice, fields], { icon: actionIcon('money', 20) }), salary],
    read(form) {
      const hasSalary = !salary.hidden && (form.querySelector('[name="base"]').value.trim() || form.querySelector('.benefit > .check input:checked'));
      return { ...readOccupations(form), ...(hasSalary && { salary: readSalary(form) }) };
    },
  };
}

const block = (title, end, ...content) => h('div', { class: 'payers' }, h('div', { class: 'payers-head' }, h('h5', {}, title), end), content);

function occupationPart(member, { change }) {
  const { form, show } = itemForm({
    id: `occupations-${member.id}`,
    build: () => occupationFields(member).fields,
    save: () => change(() => {
      const input = { ...member, ...readOccupations(form) };
      markSent(form);
      return api.updateMember(member.id, input);
    }, savedMessage(member, 'member', member.name)),
  });
  const { occupations, socialSecurity } = member;
  const main = mainOccupation(member);
  return block(t('livesOn'), null, h('ul', { class: 'rows' }, h('li', { 'data-occupations': occupations.join(' ') },
    h('span', { class: 'grow' }, occupations.length ? occupations.map((item) => `${t(`occupations.${item}`)}${occupations.length > 1 && item === main ? ` (${t('main')})` : ''}`).join(' · ') : t('notDefined'),
      socialSecurity !== null && h('div', { class: 'muted' }, t(socialSecurity ? 'inSocialSecurity' : 'notInSocialSecurity'))),
    iconButton('edit', 'edit', ({ target }) => show(member, target.closest('li'))))));
}

/** Everything about what a member lives on. It stays open after a change, to add the next thing. */
function openWork({ id, name }, context) {
  openPopup(context, {
    title: t('workAndRevenues'),
    about: name,
    icon: actionIcon('money', 22),
    stays: true,
    draw: (inside) => {
      const { state, now } = inside;
      const member = state.config.members.find((item) => item.id === id);
      if (!member) return null;
      const year = state.year ?? now.getFullYear();
      const total = sum(salaryLines(year, state.household, [member]).flatMap(({ values }) => values));
      const hasSalary = state.household.salaries.some(({ memberId }) => memberId === id);
      const missing = missingOf(member, inside);
      /** The part where it is missing says so, below its title. */
      const withNotice = (key, part) => {
        if (missing === key) [part].flat()[0].firstElementChild.after(todo(t(`${key}Missing`), { detail: t('untilThen') }));
        return part;
      };
      return [
        withNotice('work', occupationPart(member, inside)),
        (member.occupations.includes('employee') || hasSalary) && withNotice('salary', salaryPart(member, inside)),
        hasSalary && total > 0 && h('p', { class: 'muted' }, t('paidInYear', { amount: formatMoney(total), year })),
        hasSalary && vacationPart(member, inside),
        withNotice('freelance', receiptsPart(member, inside)),
        incomePart(member, inside),
      ];
    },
  });
}

/** The drawing that opens what a member lives on. It is marked while that is not known. */
export function workButton(member, context) {
  const missing = missingOf(member, context);
  const work = iconButton('money', 'workAndRevenues', () => openWork(member, context), `work-button${missing ? ' pending' : ''}`);
  if (missing) {
    const text = `${t('workAndRevenues')}: ${t(`${missing}Missing`)}`;
    work.setAttribute('aria-label', text);
    work.dataset.tip = text;
    work.dataset.missingPart = t('workAndRevenues');
    work.append(h('span', { class: 'mark alert', 'aria-hidden': 'true' }, actionIcon('alert', 12)));
  }
  return work;
}
