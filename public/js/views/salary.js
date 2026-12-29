// What a company pays a member: the gross amount with its discounts, and the bonuses that are received, with what reaches the account.
import { api } from '../api.js';
import { MONTHS, parseAmount } from '../budget.js';
import { h } from '../dom.js';
import { formatMoney, formatMonth, formatNumber, monthName, t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { TAX_SITUATIONS, isReduced, taxBracket, taxTableYear } from '../irs.js';
import { dateInput } from '../popups.js';
import { MUNICIPAL_HOLIDAYS, SOCIAL_SECURITY, USUAL_PAY_DAY, countedMonth, payOf, prizeTotal, salaryPeriods } from '../work.js';
import { dateText } from './charges.js';
import { field, iconButton, itemForm, markSent, options, section } from './forms.js';
import { related, removedMessage, savedMessage } from './messages.js';

const NUMBERS = MONTHS.map((_, index) => index + 1);
const DAYS = Array.from({ length: 31 }, (_, day) => day + 1);
const pad = (value) => String(value).padStart(2, '0');
const longMonth = (month) => monthName(month - 1, 'long');
const percent = (value) => `${formatNumber(value)}%`;
const hasValue = (value) => value !== null && value !== undefined;
const numberInput = (name, value, attributes) => h('input', { name, inputmode: 'decimal', autocomplete: 'off', value: hasValue(value) ? formatNumber(value) : null, placeholder: t('optional'), ...attributes });
const mustInput = (name, value, attributes) => numberInput(name, value, { required: true, placeholder: null, ...attributes });
/** The month of a payslip, which is always chosen by who fills in the form. */
const monthSelect = (name, value, required = true) => h('select', { name, required }, h('option', { value: '' }, t('chooseMonth')), options(NUMBERS, value, longMonth));

/** Something that is only received by some: its fields are off until it is chosen. */
function benefit(name, title, isOn, ...fields) {
  const box = h('fieldset', { class: 'fields', disabled: !isOn }, fields);
  return h('div', { class: 'benefit full' },
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked: isOn, onchange: ({ target }) => { box.disabled = !target.checked; } }), title), box);
}

function prizeFields(prize) {
  const months = h('div', { class: 'fields full prize-months' });
  const add = (value) => months.append(field(t('prizePart', { number: months.children.length + 1 }), monthSelect('prizeMonth', value, months.children.length === 0)));
  (prize?.months ?? [undefined]).forEach(add);
  return [
    field(t('prizeIs'), h('select', { name: 'prizeUnit' }, options(['percent', 'amount'], hasValue(prize?.amount) ? 'amount' : 'percent', (value) => t(`prizeUnits.${value}`)))),
    field(t('prizeValue'), mustInput('prize', prize?.amount ?? prize?.percent)),
    h('label', { class: 'check full' }, h('input', { type: 'checkbox', name: 'prizeSocial', checked: prize?.social }), t('prizeSocial')),
    months,
    h('button', { type: 'button', class: 'add-part', onclick: () => {
      add();
      months.lastChild.querySelector('select').focus();
    } }, t('anotherPart')),
    h('p', { class: 'muted full' }, t('prizeHint')),
  ];
}

/** What reaches the account, for what is in the form. Nothing while the amount is not a number. */
function paySummary(item) {
  if (!item.base) return [h('p', { class: 'muted' }, t('netLater'))];
  const year = Number(item.from?.slice(0, 4)) || new Date().getFullYear();
  const first = Number(item.from?.slice(5)) || 1;
  const payslip = (month) => `${year + (month < first ? 1 : 0)}-${pad(month)}`;
  const monthly = payOf(item, payslip(12)); // a month like the others, without a tax that was reduced
  const line = (name, { gross, social, tax, other, net }, detail) => h('li', {}, h('span', { class: 'grow' }, h('strong', {}, name), detail && h('span', { class: 'muted' }, ` ${detail}`),
    h('div', { class: 'muted' }, [t('grossPart', { amount: formatMoney(gross) }), social > 0 && t('socialPart', { amount: formatMoney(social) }), tax > 0 && t('taxPart', { amount: formatMoney(tax) }), other > 0 && t('otherPart', { amount: formatMoney(other) })].filter(Boolean).join(' − '))),
  h('strong', { class: 'net' }, formatMoney(net)));
  const counted = (month) => [t('countsIn', { month: longMonth(Number(countedMonth(payslip(month), item).slice(5))) }), isReduced(payslip(month)) && t('reducedTax', { month: formatMonth(payslip(month)) })].filter(Boolean).join(' · ');
  const extra = (kind, month) => {
    const part = month && payOf(item, payslip(month))[kind];
    return part && line(t(`incomeKinds.${kind}`), part, counted(month));
  };
  return [
    h('ul', { class: 'rows' }, line(t('eachMonth'), monthly.salary), extra('holidayBonus', item.holidayBonus?.month), extra('christmasBonus', item.christmasBonus?.month), item.prize?.months.map((month) => extra('bonus', month))),
    item.prize && h('p', { class: 'muted' }, t('prizeWorth', { amount: formatMoney(prizeTotal(item)), count: item.prize.months.length })),
    h('p', { class: 'muted' }, t('taxTables', { year: taxTableYear(year), percent: percent(monthly.salary.tax / item.base * 100) })),
  ];
}

/** The fields of a salary, together. The one before gives what usually stays the same. */
export function salaryFields(item, before, context, { required = true } = {}) {
  const start = item ?? before;
  // A bonus is normally the same as the salary, and only then its amount is not typed.
  const bonus = (name, value) => {
    const isSame = !hasValue(value?.amount);
    const amount = mustInput(name, value?.amount, { disabled: isSame });
    return [
      h('label', { class: 'check full' }, h('input', { type: 'checkbox', name: `${name}Same`, checked: isSame, onchange: ({ target }) => { amount.disabled = target.checked; } }), t('sameAsSalary')),
      field(t('grossAmount'), amount), field(t('inPayslip'), monthSelect(`${name}Month`, value?.month)),
    ];
  };
  const isKnown = !start?.municipalHoliday || MUNICIPAL_HOLIDAYS.includes(start.municipalHoliday);
  const [otherMonth, otherDay] = (isKnown ? '' : start.municipalHoliday).split('-').map(Number);
  const other = [field(t('day'), h('select', { name: 'municipalDay' }, options(DAYS, otherDay, String))), field(t('month'), h('select', { name: 'municipalMonth' }, options(NUMBERS, otherMonth, longMonth)))];
  const municipal = h('select', { name: 'municipal', onchange: () => showOther() }, h('option', { value: '' }, t('noneOfThem')),
    options([...MUNICIPAL_HOLIDAYS, 'other'], isKnown ? start?.municipalHoliday : 'other', (value) => t(`municipalHolidays.${value}`)));
  const showOther = () => other.forEach((box) => { box.hidden = municipal.value !== 'other'; });
  showOther();
  const summary = h('div', { class: 'pay-summary full', role: 'status' });
  const bracket = h('output', { name: 'taxBracket' });
  const root = h('div', { class: 'cards full salary-fields' },
    section(t('salary'), [
      field(t('employer'), h('input', { name: 'employer', maxlength: 60, autocomplete: 'off', value: start?.employer, placeholder: t('optional') }), 'wide'),
      field(t('salaryBase'), numberInput('base', start?.base, required && { required: true, placeholder: null })),
      field(t('payDay'), h('select', { name: 'payDay' }, options(DAYS, start?.payDay ?? USUAL_PAY_DAY, String))),
      h('p', { class: 'muted full' }, t('payDayHint')),
    ], { icon: actionIcon('money', 20) }),
    section(t('discounts'), [
      field(t('socialSecurityRate'), numberInput('socialSecurityRate', start?.socialSecurity ?? SOCIAL_SECURITY, { placeholder: null })),
      field(t('taxSituation'), h('select', { name: 'taxSituation' }, options(TAX_SITUATIONS, start?.taxSituation ?? 'single', (value) => t(`taxSituations.${value}`))), 'wide'),
      field(t('dependants'), h('select', { name: 'dependants' }, options(Array.from({ length: 11 }, (_, count) => count), start?.dependants ?? 0, String))),
      field(t('taxBracket'), bracket),
      field(t('deductions'), numberInput('deductions', start?.deductions)),
      h('p', { class: 'muted full' }, t('discountsHint')),
    ], { icon: actionIcon('document', 20) }),
    section(t('benefits'), [
      benefit('hasMeal', t('incomeKinds.mealAllowance'), hasValue(start?.mealRate), field(t('mealRate'), mustInput('mealRate', start?.mealRate))),
      benefit('hasHoliday', t('incomeKinds.holidayBonus'), Boolean(start?.holidayBonus), bonus('holidayBonus', start?.holidayBonus)),
      benefit('hasChristmas', t('incomeKinds.christmasBonus'), Boolean(start?.christmasBonus), bonus('christmasBonus', start?.christmasBonus)),
      benefit('hasPrize', t('incomeKinds.bonus'), Boolean(start?.prize), prizeFields(start?.prize)),
    ], { icon: actionIcon('money', 20) }),
    section(t('companyHolidays'), [
      h('label', { class: 'full check' }, h('input', { type: 'checkbox', name: 'carnival', checked: start?.carnival ?? true }), t('carnivalOff')),
      field(t('holidays.municipal'), municipal, 'wide'), other,
      h('p', { class: 'muted full' }, t('companyHolidaysHint')),
    ], { icon: actionIcon('calendar', 20) }),
    section(t('formSections.period'), [
      field(t('salaryFrom'), dateInput({ type: 'month', name: 'salaryFrom', required, value: item?.from ?? dateText(context.now).slice(0, 7) })),
      item && field(t('salaryTo'), dateInput({ type: 'month', name: 'salaryTo', value: item.to })),
    ], { icon: actionIcon('calendar', 20) }),
    section(t('netPay'), [summary], { icon: actionIcon('money', 20), class: 'net-pay' }));
  const update = () => {
    bracket.textContent = '–';
    try {
      const salary = readSalary(root);
      summary.replaceChildren(...paySummary(salary).filter(Boolean));
      if (salary.base) bracket.textContent = percent(taxBracket(salary.base, salary, `${salary.from.slice(0, 4)}-12`));
      for (const name of ['holidayBonus', 'christmasBonus']) root.querySelector(`[name="${name}"]`).placeholder = salary.base ? formatNumber(salary.base) : '';
    } catch { // a number that is not finished
      summary.replaceChildren(h('p', { class: 'muted' }, t('netLater')));
    }
  };
  for (const event of ['input', 'change', 'click']) root.addEventListener(event, update);
  update();
  return root;
}

/** What is in the fields. A bonus that was not chosen is null, and so is a month that is still to choose. */
export function readSalary(root) {
  const input = (name) => root.querySelector(`[name="${name}"]`);
  const amount = (name) => parseAmount(input(name).value);
  const number = (value) => (value ? Number(value) : null);
  const bonus = (tick, name) => (input(tick).checked ? { amount: input(`${name}Same`).checked ? null : amount(name), month: number(input(`${name}Month`).value) } : null);
  const prize = () => {
    const isAmount = input('prizeUnit').value === 'amount';
    return {
      percent: isAmount ? null : amount('prize'), amount: isAmount ? amount('prize') : null, social: input('prizeSocial').checked,
      months: [...root.querySelectorAll('[name="prizeMonth"]')].map(({ value }) => number(value)).filter(Boolean),
    };
  };
  const municipal = input('municipal').value;
  return {
    employer: input('employer').value, base: amount('base'), payDay: Number(input('payDay').value),
    socialSecurity: amount('socialSecurityRate') ?? 0, taxSituation: input('taxSituation').value, dependants: Number(input('dependants').value), deductions: amount('deductions'),
    mealRate: input('hasMeal').checked ? amount('mealRate') : null,
    holidayBonus: bonus('hasHoliday', 'holidayBonus'), christmasBonus: bonus('hasChristmas', 'christmasBonus'), prize: input('hasPrize').checked ? prize() : null,
    carnival: input('carnival').checked, municipalHoliday: municipal === 'other' ? `${pad(input('municipalMonth').value)}-${pad(input('municipalDay').value)}` : municipal || null,
    from: input('salaryFrom').value, to: input('salaryTo')?.value || null,
  };
}

/** What the company paid and pays, from the newest. */
export function salaryPart(member, context) {
  const { state, change } = context;
  const periods = salaryPeriods(state.household.salaries, member.id);
  const { form, show, place } = itemForm({
    id: `salary-${member.id}`,
    addLabel: periods.length ? 'addAmount' : 'addSalary',
    addIcon: periods.length ? 'add' : undefined,
    about: member.name,
    nameOf: () => t('salary'),
    build: (item) => [salaryFields(item, periods.at(-1)?.item, context)],
    save: (item) => change(() => {
      const input = { memberId: member.id, ...readSalary(form) };
      markSent(form);
      return item ? api.updateInHousehold('salaries', item.id, input) : api.addToHousehold('salaries', input);
    }, savedMessage(item, 'income', t('salary'), related('member', member.name), related('grossAmount', form.querySelector('[name="base"]').value))),
    remove: (item) => change(() => api.removeFromHousehold('salaries', item.id), removedMessage([t('salary'), member.name].join(' · '))),
  });
  const row = ({ item, from, to }) => {
    const { net } = payOf(item, `${from.slice(0, 4)}-12`).salary;
    const received = [
      hasValue(item.mealRate) && t('mealPerDay', { amount: formatMoney(item.mealRate) }),
      ...['holidayBonus', 'christmasBonus'].map((kind) => item[kind] && `${t(`incomeKinds.${kind}`)}: ${longMonth(item[kind].month)}`),
      item.prize && `${t('incomeKinds.bonus')}: ${item.prize.months.map(longMonth).join(', ')}`,
    ].filter(Boolean);
    return h('li', { 'data-salary': item.id },
      h('span', { class: 'grow' }, t('netPerMonth', { amount: formatMoney(net) }),
        h('span', { class: 'muted' }, ` ${[t('payslipSince', { month: formatMonth(from) }), to && t('payslipUntil', { month: formatMonth(to) })].filter(Boolean).join(' ')}`),
        h('div', { class: 'muted' }, [t('grossPart', { amount: formatMoney(item.base) }), item.employer, t('paidOnDay', { day: item.payDay })].filter(Boolean).join(' · ')),
        received.length > 0 && h('div', { class: 'muted' }, received.join(' · '))),
      iconButton('edit', 'edit', ({ target }) => show(item, target.closest('li'))));
  };
  return h('div', { class: 'payers salaries' }, h('div', { class: 'payers-head' }, h('h5', {}, t('salary')), place),
    periods.length ? h('ul', { class: 'rows' }, periods.toReversed().map(row)) : h('p', { class: 'muted' }, t('noSalary')));
}
