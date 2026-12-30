// The condominium of a property: what is paid now, its history, and its part in the forms of a property and of a charge.
import { parseAmount } from '../budget.js';
import { chargePeriods, missingCondominium } from '../charges.js';
import { h } from '../dom.js';
import { amountNow, amountPeriods, dayBefore, yearAfter } from '../household.js';
import { formatMoney, formatNumber, formatShortDate, t } from '../i18n.js';
import { actionIcon, billIcon } from '../icons.js';
import { amountForm, amountRows, dueDayField, isOn, periodFields } from './amounts.js';
import { chosenShares, dateText, payerFields, payersOf, peopleOf, period } from './charges.js';
import { alertMark, factList, field, fold, iconButton, todo } from './forms.js';
import { openPopup } from './popup.js';

const KIND = 'condominium';

/**
 * The condominium inside another form: { fields, show(isPaid), read(form) }. It starts with what is paid now. A later start
 * is a new amount, that leaves this one in the history, and any other change corrects it. read() gives nothing when
 * nothing was changed. "shares" is who is chosen to pay at first, and "required" says that it cannot be left for later.
 */
export function condominiumFields(house, { state, now }, { shares, required = !house?.paysCondominium } = {}) {
  const today = dateText(now);
  const item = house && amountNow(state.household.amounts, house.id, KIND, today)?.item;
  const periods = house ? chargePeriods(state.household.charges, { kind: KIND, placeId: house.id }) : [];
  const newYear = `${now.getFullYear()}-01-01`;
  const [start, end] = periodFields(['condominiumFrom', 'condominiumTo'], item?.from ?? newYear, item ? item.to : yearAfter(newYear));
  const payers = h('div', { class: 'fields full' }, payerFields(state, shares ?? (periods.findLast(({ from }) => from <= today) ?? periods.at(-1))?.shares, { required }).fields);
  const note = h('p', { class: 'muted form-hint', role: 'status' });
  const fields = h('fieldset', { class: 'condominium full', onchange: () => update() }, h('div', { class: 'fields' },
    field(t('monthlyAmount'), h('input', { name: 'condominiumAmount', required: required || Boolean(item), autocomplete: 'off', inputmode: 'decimal', value: item && formatNumber(item.amount) })),
    dueDayField(item?.dueDay, required || Boolean(item?.dueDay)), start, end, payers, note));

  // When who pays changed after the amount started, each change is corrected in the history.
  const changedLater = Boolean(item) && periods.some(({ from }) => from > item.from);
  function update() {
    const from = start.querySelector('input').value;
    const isNew = !item || from > item.from;
    payers.hidden = changedLater && !isNew;
    note.textContent = !item ? t('amountHints.condominium')
      : [isNew ? t('condominiumNew', { date: formatShortDate(dayBefore(from)) }) : t('condominiumCorrected'), payers.hidden && t('payersInHistory')].filter(Boolean).join(' ');
  }
  update();
  const typed = () => [...fields.querySelectorAll('input, select')].map(({ value }) => value).join('|');
  const saved = typed();

  return {
    fields,
    show(isPaid) {
      fields.hidden = !isPaid;
      fields.disabled = !isPaid;
    },
    read(form) {
      const { elements } = form;
      if (required && !fields.disabled && !elements.payer.value) throw new Error('payerMissing');
      if (fields.disabled || ((item || !required) && typed() === saved)) return undefined;
      return {
        id: item?.id, amount: parseAmount(elements.condominiumAmount.value), dueDay: Number(elements.dueDay.value), from: elements.condominiumFrom.value || null, to: elements.condominiumTo.value || null,
        shares: payers.hidden ? undefined : chosenShares(form, state.config.members),
      };
    },
  };
}

/** Every amount it had and everyone who paid it, where both are corrected. */
export function openCondominium(house, context) {
  openPopup(context, {
    title: t('condominiumHistory'),
    about: house.name,
    icon: actionIcon('history', 22),
    draw: (inside) => {
      const periods = amountPeriods(inside.state.household.amounts, house.id, KIND).reverse();
      const { show, place } = amountForm(house, KIND, inside, periods, { id: `${KIND}-history-${house.id}`, addIcon: 'add' });
      return [
        h('div', { class: 'payers' }, h('div', { class: 'payers-head' }, h('h5', {}, t('amountsPaid')), place),
          amountRows(house, periods, show) || h('p', { class: 'muted' }, t('noAmounts'))),
        payersOf({ kind: KIND, placeId: house.id }, inside),
      ];
    },
  });
}

/** What is paid now, in a section that closes, and is yellow while the amount or who pays is missing. What was before is in the history, behind a small button. */
export function condominiumOf(house, context) {
  const { state, now } = context;
  const today = dateText(now);
  const periods = amountPeriods(state.household.amounts, house.id, KIND).reverse();
  const { show, place } = amountForm(house, KIND, context, periods, { addIcon: 'add' });
  const shown = amountNow(state.household.amounts, house.id, KIND, today);
  const isValid = Boolean(shown) && isOn(today)(shown);
  const payers = chargePeriods(state.household.charges, { kind: KIND, placeId: house.id }).find(isOn(today));
  const to = [shown?.to, house.to].filter(Boolean).sort()[0];
  const missing = missingText(house, context);
  return fold(`${KIND}-of-${house.id}`, {
    'data-amounts': KIND, icon: billIcon(KIND, 22), title: t(`amounts.${KIND}`),
    end: [missing && alertMark(missing), payers && peopleOf(payers.shares, state), isValid ? h('strong', {}, formatMoney(shown.amount)) : h('span', { class: 'muted' }, t('nobody'))],
  },
    shown && !isValid && shown.to < today && h('p', { class: 'needs' }, t('condominiumEnded', { date: formatShortDate(shown.to) })),
    !shown && h('p', { class: 'muted' }, t('noAmounts')),
    h('div', { class: 'amount-now', 'data-amount': shown?.item.id },
      shown && factList([
        [t('monthlyAmount'), formatMoney(shown.amount)], [t('dueDay'), shown.item.dueDay], [t('amountPeriod'), period({ from: shown.from, to })],
        [t('whoPays'), payers ? peopleOf(payers.shares, state) : t('nobody')],
      ]),
      h('span', { class: 'actions' },
        shown && iconButton('edit', 'edit', () => show(shown.item)), place, iconButton('history', 'condominiumHistory', () => openCondominium(house, context)))));
}

/** What is missing in the condominium of a property, or nothing. */
function missingText(house, context) {
  const missing = missingCondominium(house, context.state.household, dateText(context.now));
  return missing.length > 0 && t('condominiumMissing', { what: missing.map((name) => t(`condominiumParts.${name}`)).join(', ') });
}

/** Says at the top of a property what is missing in its condominium, with a way to complete it. */
export function condominiumNotice(house, context) {
  const missing = missingText(house, context);
  return missing && todo(missing, { action: h('button', { type: 'button', class: 'link', onclick: () => openCondominium(house, context) }, t('complete')) });
}
