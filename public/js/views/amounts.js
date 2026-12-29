// What a property costs or gives each month: the rent, the home loan with what is still owed, and the parts shared with the condominium.
import { api } from '../api.js';
import { parseAmount } from '../budget.js';
import { chargePeriods } from '../charges.js';
import { h } from '../dom.js';
import { AMOUNT_KINDS, amountKindsOf, amountPeriods, loanOf, yearAfter } from '../household.js';
import { formatMoney, formatNumber, formatShortDate, t } from '../i18n.js';
import { actionIcon, billIcon } from '../icons.js';
import { dateInput } from '../popups.js';
import { chosenShares, dateText, namesOfShares, payerSection, payersFor, payersOf, peopleOf, period, periodSection } from './charges.js';
import { field, fold, iconButton, itemForm, markSent, options, section } from './forms.js';
import { related, removedMessage, savedMessage } from './messages.js';

const DAYS = Array.from({ length: 31 }, (_, index) => index + 1);
/** The last day of each month to pay the condominium, chosen from a list. */
export const dueDayField = (day, required = true) => field(t('dueDay'), h('select', { name: 'dueDay', required }, !day && h('option', { value: '' }, t('choose')), options(DAYS, day, String)));
/** From when and until when. The condominium is defined for 12 months, until another end is chosen. */
export function periodFields([fromName, toName], from, to, isYearly = true) {
  let chosen = !isYearly;
  const end = dateInput({ type: 'date', name: toName, value: to, onchange: () => { chosen = true; } });
  const start = dateInput({ type: 'date', name: fromName, required: true, value: from, onchange: ({ target }) => { if (!chosen && target.value) end.querySelector('input').value = yearAfter(target.value); } });
  return [field(t('startDate'), start), field(t('endDate'), end)];
}

/** What was repaid of the home loan of a property, and what is still owed. With nothing owed, the property is paid. */
function loanParts(house, { state, change }) {
  const { entries, debt, paidOff, paidOn } = loanOf(state.household.loans, house.id);
  const { form, show, place } = itemForm({
    id: `loan-${house.id}`,
    addLabel: 'repayLoan',
    icon: billIcon('mortgage', 22),
    about: house.name,
    nameOf: () => t('amounts.mortgage'),
    build: (item) => {
      const before = item ? entries[entries.indexOf(item) - 1]?.debt ?? null : debt;
      const amount = (name, value) => h('input', { name, inputmode: 'decimal', autocomplete: 'off', value: value != null && formatNumber(value) });
      const all = h('input', { type: 'checkbox', name: 'allPaid', checked: item?.debt === 0, onchange: () => update() });
      const [repaid, left] = [amount('repaid', item?.repaid), amount('debt', item?.debt)];
      left.required = true;
      const date = dateInput({ type: 'date', name: 'date', required: true, value: item?.date });
      const [dateField, leftField] = [field(t('date'), date), field(t('debtAfter'), left)];
      const isFirst = !entries.length || (item && entries.length === 1); // when it was paid can be unknown
      repaid.oninput = () => {
        const value = parseAmount(repaid.value);
        if (before !== null && Number.isFinite(value) && value <= before) left.value = formatNumber(before - value);
      };
      function update() {
        const [input, mark] = [date.querySelector('input'), dateField.querySelector('.star')];
        leftField.hidden = all.checked;
        left.disabled = all.checked;
        input.required = !(all.checked && isFirst);
        mark.hidden = !input.required;
        if (all.checked && before !== null && !repaid.value) repaid.value = formatNumber(before);
      }
      update();
      return [
        before !== null && h('p', { class: 'full' }, t('owedNow', { amount: formatMoney(before) })),
        h('label', { class: 'full check' }, all, t('allRepaid')), dateField, field(t('repaid'), repaid), leftField,
        h('p', { class: 'muted form-hint' }, t(isFirst ? 'firstRepaymentHint' : 'repaymentHint')),
      ];
    },
    save: (item, { elements }) => change(() => {
      const input = { houseId: house.id, date: elements.date.value || null, repaid: parseAmount(elements.repaid.value), debt: elements.allPaid.checked ? 0 : parseAmount(elements.debt.value) };
      markSent(form);
      return item ? api.updateInHousehold('loans', item.id, input) : api.addToHousehold('loans', input);
    }, savedMessage(item, 'repayment', [t('amounts.mortgage'), house.name].join(' · '), related('repaid', elements.repaid.value), elements.allPaid.checked ? t(paidName(house)) : related('debtAfter', elements.debt.value))),
    remove: (item) => change(() => api.removeFromHousehold('loans', item.id), removedMessage([t('amounts.mortgage'), house.name].join(' · '))),
  });
  const list = entries.length > 0 && h('ul', { class: 'rows' }, entries.toReversed().map((item) => h('li', { 'data-loan': item.id },
    h('span', { class: 'grow' }, item.debt === 0 ? t('loanPaid') : t('stillOwed', { amount: formatMoney(item.debt) }),
      h('span', { class: 'muted' }, [item.date && ` ${formatShortDate(item.date)}`, item.repaid && t('repaidThen', { amount: formatMoney(item.repaid) })].filter(Boolean).join(' · '))),
    iconButton('edit', 'edit', ({ target }) => show(item, target.closest('li'))))));
  return { debt, paidOff, paidOn, list, place };
}
const paidName = ({ type }) => (['apartment', 'villa', 'house'].includes(type) ? 'housePaid' : 'propertyPaid');

/** Whether a period is valid on a day. */
export const isOn = (day) => ({ from, to }) => from <= day && (!to || to >= day);

/** The form of one kind of amount, for the next one or to correct one that exists, with who pays. */
export function amountForm(house, kind, context, periods, options = {}) {
  const { state, change } = context;
  const { members } = state.config;
  const target = { kind, placeId: house.id };
  const about = [t(`amounts.${kind}`), house.name].join(' · ');
  const { form, show, place } = itemForm({
    id: `${kind}-${house.id}`,
    addLabel: 'addAmount',
    icon: billIcon(kind === 'rentIncome' ? 'rent' : kind, 22),
    about,
    ...options,
    build: (item) => [
      section(t('formSections.amount'), [
        field(t('monthlyAmount'), h('input', { name: 'amount', required: true, autocomplete: 'off', inputmode: 'decimal', value: item ? formatNumber(item.amount) : null })),
        kind === 'condominium' && dueDayField((item ?? periods[0]?.item)?.dueDay),
      ], { icon: actionIcon('money', 20) }),
      periodSection(...periodFields(['from', 'to'], item?.from, item?.to, kind === 'condominium' && !item)),
      kind !== 'rentIncome' && payerSection(payersFor(target, item, context, { required: false })),
      h('p', { class: 'muted form-hint' }, t(`amountHints.${kind}`)),
    ],
    save: (item, { elements }) => change(() => {
      const input = { houseId: house.id, kind, amount: parseAmount(elements.amount.value), ...(elements.dueDay && { dueDay: Number(elements.dueDay.value) }), from: elements.from.value || null, to: elements.to.value || null, shares: chosenShares(form, members) };
      markSent(form);
      return item ? api.updateInHousehold('amounts', item.id, input) : api.addToHousehold('amounts', input);
    }, savedMessage(item, 'amount', about, related('monthlyAmount', elements.amount.value), related('dueDay', elements.dueDay?.value), related('whoPays', namesOfShares(form, members)))),
    remove: (item) => change(() => api.removeFromHousehold('amounts', item.id), removedMessage(about)),
  });
  return { show, place };
}

/** Every amount of a property, from the newest, which can be corrected. */
export const amountRows = (house, periods, show) => periods.length > 0 && h('ul', { class: 'rows' }, periods.map((item) => h('li', { 'data-amount': item.item.id },
  h('span', { class: 'grow' }, t('perMonth', { amount: formatMoney(item.amount) }), item.item.dueDay && ` · ${t('dueUntil', { day: item.item.dueDay })}`, h('span', { class: 'muted' }, ` ${period({ from: item.from, to: [item.to, house.to].filter(Boolean).sort()[0] })}`)),
  iconButton('edit', 'edit', ({ target }) => show(item.item, target.closest('li'))))));

/** One kind of amount of a property, in a section that closes: what it is now, every value it had and a form for the next one, with who pays. */
export function amountsOf(house, kind, context) {
  const { state, now } = context;
  const target = { kind, placeId: house.id };
  const isNow = isOn(dateText(now));
  const periods = amountPeriods(state.household.amounts, house.id, kind).reverse();
  const { show, place } = amountForm(house, kind, context, periods);
  const current = periods.find(isNow);
  const payers = kind !== 'rentIncome' && chargePeriods(state.household.charges, target).find(isNow);
  const rows = amountRows(house, periods, show);
  const loan = kind === 'mortgage' && loanParts(house, context);
  if (loan?.paidOff) {
    return fold(`${kind}-of-${house.id}`, {
      class: 'paid-off', 'data-amounts': kind, icon: actionIcon('paid', 22), title: t(`amounts.${kind}`), end: h('span', { class: 'status good' }, t(paidName(house))),
    },
      h('p', {}, loan.paidOn ? t('loanPaidOn', { date: formatShortDate(loan.paidOn) }) : t('loanAllPaid'), house.purchasePrice !== null && ` ${t('boughtFor', { amount: formatMoney(house.purchasePrice) })}`),
      loan.list, rows, h('div', { hidden: true }, place, loan.place), periods.length > 0 && payersOf(target, context));
  }
  return fold(`${kind}-of-${house.id}`, {
    'data-amounts': kind, icon: billIcon(kind === 'rentIncome' ? 'rent' : kind, 22), title: t(`amounts.${kind}`),
    end: [payers && peopleOf(payers.shares, state), current ? h('strong', {}, formatMoney(current.amount)) : h('span', { class: 'muted' }, t('nobody'))],
  },
    rows || h('p', { class: 'muted' }, t('noAmounts')),
    place,
    loan && [h('div', { class: 'loan' }, h('h5', {}, t('debt')), loan.list || h('p', { class: 'muted' }, t('noDebtKnown')), loan.place)],
    kind !== 'rentIncome' && payersOf(target, context));
}

/** The amounts a property has now, and those it had before. */
export const amountKindsShown = (house, { state }) => AMOUNT_KINDS.filter((kind) =>
  amountKindsOf(house).includes(kind) || state.household.amounts.some((item) => item.houseId === house.id && item.kind === kind));
