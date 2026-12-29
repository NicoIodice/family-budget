// What a member lives on: a job, green receipts or nothing, what the company pays, the vacations and the other revenues.
import { api } from '../api.js';
import { MONTHS, budgetMonth, parseAmount, sum } from '../budget.js';
import { h } from '../dom.js';
import { formatCount, formatMoney, formatMonth, formatNumber, formatShortDate, monthName, t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { LONE_OCCUPATIONS, OCCUPATIONS, USUAL_MONTHS, USUAL_PAY_DAY, countedMonth, daysAway, mainOccupation, mealDays, missingRevenue, salaryIn, salaryLines, salaryPeriods, weekdayHolidays } from '../work.js';
import { dateInput } from '../popups.js';
import { dateText } from './charges.js';
import { checkbox, checked, field, iconButton, itemForm, markSent, options, section } from './forms.js';
import { incomePart, receiptsPart } from './incomes.js';
import { related, removedMessage, savedMessage } from './messages.js';
import { openPopup } from './popup.js';

const NUMBERS = MONTHS.map((_, index) => index + 1);
const longMonth = (month) => monthName(month - 1, 'long');
const amountInput = (name, value, attributes) => h('input', { name, inputmode: 'decimal', autocomplete: 'off', value: value ? formatNumber(value) : null, placeholder: t('optional'), ...attributes });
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

/** What the company pays, in cards. The one before gives what usually stays the same. */
function salaryFields(item, before, context, { required = true } = {}) {
  const start = item ?? before;
  const [holidayMonth, holidayDay] = (start?.municipalHoliday ?? '').split('-').map(Number);
  const bonus = (kind) => [
    field(t(`incomeKinds.${kind}`), amountInput(kind, start?.[kind])),
    field(t('paidInMonth'), h('select', { name: kind === 'holidayBonus' ? 'holidayMonth' : 'christmasMonth' }, options(NUMBERS, start?.[kind === 'holidayBonus' ? 'holidayMonth' : 'christmasMonth'] ?? USUAL_MONTHS[kind], longMonth))),
  ];
  return [
    section(t('salary'), [
      field(t('employer'), h('input', { name: 'employer', maxlength: 60, autocomplete: 'off', value: start?.employer, placeholder: t('optional') }), 'wide'),
      field(t('salaryBase'), amountInput('base', start?.base, required && { required: true, placeholder: null })),
      field(t('mealRate'), amountInput('mealRate', start?.mealRate)),
      bonus('holidayBonus'), bonus('christmasBonus'),
      field(t('payDay'), h('select', { name: 'payDay' }, options(Array.from({ length: 31 }, (_, day) => day + 1), start?.payDay ?? USUAL_PAY_DAY, String))),
      h('p', { class: 'muted full' }, `${t('salaryHint')} ${t('payDayHint')}`),
    ], { icon: actionIcon('money', 20) }),
    section(t('companyHolidays'), [
      h('label', { class: 'full check' }, h('input', { type: 'checkbox', name: 'carnival', checked: start?.carnival ?? true }), t('carnivalOff')),
      field(t('municipalDay'), h('select', { name: 'municipalDay' }, h('option', { value: '' }, t('noneOfThem')), options(Array.from({ length: 31 }, (_, day) => day + 1), holidayDay, String))),
      field(t('month'), h('select', { name: 'municipalMonth' }, options(NUMBERS, holidayMonth || 6, longMonth))),
      h('p', { class: 'muted full' }, t('companyHolidaysHint')),
    ], { icon: actionIcon('calendar', 20) }),
    section(t('formSections.period'), [
      field(t('salaryFrom'), dateInput({ type: 'month', name: 'salaryFrom', required, value: item?.from ?? dateText(context.now).slice(0, 7) })),
      item && field(t('salaryTo'), dateInput({ type: 'month', name: 'salaryTo', value: item.to })),
    ], { icon: actionIcon('calendar', 20) }),
  ];
}
function readSalary({ elements }) {
  const amount = (name) => parseAmount(elements[name].value);
  const pad = (value) => value.padStart(2, '0');
  return {
    employer: elements.employer.value, base: amount('base'), mealRate: amount('mealRate'), holidayBonus: amount('holidayBonus'), christmasBonus: amount('christmasBonus'),
    holidayMonth: Number(elements.holidayMonth.value), christmasMonth: Number(elements.christmasMonth.value), carnival: elements.carnival.checked,
    municipalHoliday: elements.municipalDay.value ? `${pad(elements.municipalMonth.value)}-${pad(elements.municipalDay.value)}` : null,
    payDay: Number(elements.payDay.value), from: elements.salaryFrom.value, to: elements.salaryTo?.value || null,
  };
}

/**
 * What a member lives on, as a part of their form. A new one can have the salary at once. It can be left for later, and
 * then a notice says that nothing of this member goes to the overview.
 */
export function workFields(member, context) {
  const notice = h('p', { class: 'needs pending full', role: 'status' });
  const salary = h('div', { class: 'cards' }, member ? [] : salaryFields(null, null, context, { required: false }));
  const update = (occupations) => {
    const isEmployee = occupations.includes('employee');
    salary.hidden = Boolean(member) || !isEmployee;
    const isFreelancer = occupations.includes('freelancer') && !(member && context.state.household.incomes.some(({ memberId, kind }) => memberId === member.id && kind === 'freelance'));
    const key = !occupations.length ? 'workMissing' : isEmployee && !member && !salary.querySelector('[name="base"]').value.trim() ? 'salaryMissing' : isFreelancer ? 'receiptsLater' : null;
    notice.textContent = key ? t(key) : '';
    notice.hidden = !key;
  };
  const { fields, update: start } = occupationFields(member, update);
  salary.addEventListener('input', start);
  start();
  return {
    fields: [section(t('work'), [notice, fields], { icon: actionIcon('money', 20) }), salary],
    read(form) {
      const { elements } = form;
      const hasSalary = !salary.hidden && ['base', 'mealRate', 'holidayBonus', 'christmasBonus'].some((name) => elements[name].value.trim());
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

/** "2,00 € in the payslip of July, which counts in August". */
const bonusText = (item, kind, month) => {
  const counted = Number(countedMonth(`2030-${String(month).padStart(2, '0')}`, item).slice(5));
  return item[kind] && t(counted === month ? 'bonusInMonth' : 'bonusCounted', { name: t(`incomeKinds.${kind}`), amount: formatMoney(item[kind]), month: longMonth(month), counted: longMonth(counted) });
};

function salaryPart(member, context) {
  const { state, change } = context;
  const periods = salaryPeriods(state.household.salaries, member.id);
  const { form, show, place } = itemForm({
    id: `salary-${member.id}`,
    addLabel: periods.length ? 'addAmount' : 'addSalary',
    addIcon: periods.length ? 'add' : undefined,
    about: member.name,
    nameOf: () => t('salary'),
    build: (item) => salaryFields(item, periods.at(-1)?.item, context),
    save: (item) => change(() => {
      const input = { memberId: member.id, ...readSalary(form) };
      markSent(form);
      return item ? api.updateInHousehold('salaries', item.id, input) : api.addToHousehold('salaries', input);
    }, savedMessage(item, 'income', t('salary'), related('member', member.name), related('amount', form.elements.base.value))),
    remove: (item) => change(() => api.removeFromHousehold('salaries', item.id), removedMessage([t('salary'), member.name].join(' · '))),
  });
  const row = ({ item, from, to }) => h('li', { 'data-salary': item.id },
    h('span', { class: 'grow' }, t('perMonth', { amount: formatMoney(item.base) }),
      h('span', { class: 'muted' }, ` ${[t('payslipSince', { month: formatMonth(from) }), to && t('payslipUntil', { month: formatMonth(to) })].filter(Boolean).join(' ')}`),
      h('div', { class: 'muted' }, [item.employer, t('paidOnDay', { day: item.payDay }), item.mealRate && t('mealPerDay', { amount: formatMoney(item.mealRate) }),
        bonusText(item, 'holidayBonus', item.holidayMonth), bonusText(item, 'christmasBonus', item.christmasMonth)].filter(Boolean).join(' · '))),
    iconButton('edit', 'edit', ({ target }) => show(item, target.closest('li'))));
  return block(t('salary'), place, periods.length ? h('ul', { class: 'rows' }, periods.toReversed().map(row)) : h('p', { class: 'muted' }, t('noSalary')));
}

/** The vacations of each year, with the days of work and the holidays that the meal allowance depends on. */
function vacationPart(member, context) {
  const { state, change, now } = context;
  const { salaries, absences } = state.household;
  const saved = absences.filter(({ memberId }) => memberId === member.id);
  const years = [...new Set([...saved.map(({ year }) => year), now.getFullYear(), now.getFullYear() + 1])].sort().reverse();
  const { form, show } = itemForm({
    id: `vacation-${member.id}`,
    nameOf: ({ year }) => t('vacationsOf', { year }),
    build: ({ year, periods }) => {
      let count = 0;
      const range = { min: `${year}-01-01`, max: `${year}-12-31` };
      const rowOf = (item) => {
        const index = count++;
        return h('div', { class: 'fields full vacation' }, field(t('vacationFrom'), dateInput({ type: 'date', name: `from-${index}`, value: item?.from, ...range })), field(t('vacationTo'), dateInput({ type: 'date', name: `to-${index}`, value: item?.to, ...range })));
      };
      const rows = h('div', { class: 'cards full' }, periods.map(rowOf), rowOf());
      return [h('p', { class: 'muted full' }, t('vacationHint')), rows, h('button', { type: 'button', onclick: () => {
        rows.append(rowOf());
        rows.lastChild.querySelector('input').focus();
      } }, t('anotherPeriod'))];
    },
    save: ({ id, year }) => change(() => {
      const periods = [...form.querySelectorAll('.vacation')].map((row) => {
        const [from, to] = [...row.querySelectorAll('input[name]')].map(({ value }) => value || null);
        return { from, to };
      }).filter(({ from, to }) => from || to);
      const input = { memberId: member.id, year, periods };
      markSent(form);
      return id ? api.updateInHousehold('absences', id, input) : api.addToHousehold('absences', input);
    }, savedMessage({ id }, 'vacation', t('vacationsOf', { year }), related('member', member.name))),
  });
  const row = (year) => {
    const item = saved.find((entry) => entry.year === year) ?? { year, periods: [] };
    const own = salaryPeriods(salaries, member.id);
    const rules = salaryIn(own, `${year}-12`) ?? own.at(-1)?.item;
    const away = daysAway(year, absences, member.id, rules);
    const days = mealDays(year, { salaries, absences }, member);
    return h('li', { 'data-year': year },
      h('span', { class: 'grow' }, h('strong', {}, String(year)), ` ${t('vacationDays', { days: formatCount(away.length) })}`,
        item.periods.length > 0 && h('div', { class: 'muted' }, item.periods.map(({ from, to }) => (from === to ? formatShortDate(from) : t('fromTo', { from: formatShortDate(from), to: formatShortDate(to) }))).join(' · ')),
        h('div', { class: 'muted work-days' }, `${t('daysOfWork')}: ${days.map((count, month) => `${monthName(month)} ${count ?? '–'}`).join(' · ')}`),
        h('div', { class: 'muted' }, `${t('holidaysOnWeekdays')}: ${weekdayHolidays(year, rules).map(({ date, name }) => `${t(`holidays.${name}`)} (${date.slice(8)}/${date.slice(5, 7)})`).join(', ')}`)),
      iconButton('edit', 'edit', ({ target }) => show(item, target.closest('li'))));
  };
  return block(t('vacations'), null, h('ul', { class: 'rows' }, years.map(row)));
}

function openWork(member, context) {
  const year = context.state.year ?? context.now.getFullYear();
  const total = sum(salaryLines(year, context.state.household, [member]).flatMap(({ values }) => values));
  openPopup(context, {
    title: t('workAndRevenues'),
    about: member.name,
    icon: actionIcon('money', 22),
    draw: (inside) => {
      const hasSalary = context.state.household.salaries.some(({ memberId }) => memberId === member.id);
      const isEmployee = member.occupations.includes('employee');
      const missing = missingOf(member, context);
      return [
        missing && h('p', { class: 'needs pending' }, t(`${missing}Missing`)),
        occupationPart(member, inside),
        (isEmployee || hasSalary) && salaryPart(member, inside),
        hasSalary && total > 0 && h('p', { class: 'muted' }, t('paidInYear', { amount: formatMoney(total), year })),
        hasSalary && vacationPart(member, inside),
        receiptsPart(member, inside),
        incomePart(member, inside),
      ];
    },
  });
}

/** The drawing that opens what a member lives on. It is marked while that is not known. */
export function workButton(member, context) {
  const isMissing = Boolean(missingOf(member, context));
  return iconButton('money', isMissing ? 'workAndRevenuesMissing' : 'workAndRevenues', () => openWork(member, context), `work-button${isMissing ? ' pending' : ''}`);
}
