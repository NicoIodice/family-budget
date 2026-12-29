// What a member receives: the salary, the bonuses and the others, each one with its history.
import { api } from '../api.js';
import { budgetMonth, parseAmount, sum } from '../budget.js';
import { h } from '../dom.js';
import { formatMoney, formatMonth, formatNumber, t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { INCOME_KINDS, ONCE_KINDS, incomeLines, incomeValues } from '../incomes.js';
import { SALARY_KINDS } from '../work.js';
import { dateInput } from '../popups.js';
import { dateText, periodSection } from './charges.js';
import { field, iconButton, itemForm, markSent, options, section } from './forms.js';
import { related, removedMessage, savedMessage } from './messages.js';
import { openPopup } from './popup.js';

export const incomeName = ({ kind, name }) => name || t(`incomeKinds.${kind}`);

/** The form of an income. With a line, the next amount of that one is added, so its kind and name are already there. */
function incomeForm(member, context, { line, ...settings } = {}) {
  const { change, now } = context;
  const { form, show, place } = itemForm({
    id: `income-${member.id}`,
    icon: actionIcon('money', 22),
    addLabel: 'addIncome',
    addIcon: 'add',
    about: member.name,
    nameOf: incomeName,
    build: (item) => {
      const start = item ?? line;
      // What the company pays is in the salary. The others can have a pension with both bonuses.
      const kinds = INCOME_KINDS.filter((value) => value === start?.kind || !SALARY_KINDS.includes(value) || (value.endsWith('Bonus') && !member.occupations.includes('employee')));
      if (member.occupations.includes('employee')) kinds.sort((a, b) => (b === 'bonus') - (a === 'bonus'));
      const kind = h('select', { name: 'kind', onchange: () => {
        if (!item) once.value = ONCE_KINDS.includes(kind.value) ? 'yes' : 'no';
        update();
      } }, options(kinds, start?.kind ?? kinds[0], (value) => t(`incomeKinds.${value}`)));
      const isOnce = item ? item.once : ONCE_KINDS.includes(start?.kind ?? kinds[0]);
      const once = h('select', { name: 'once', onchange: () => update() }, options(['no', 'yes'], isOnce ? 'yes' : 'no', (value) => t(`incomeOnce.${value}`)));
      const end = dateInput({ type: 'month', name: 'to', value: item?.to });
      const [startName, endField] = [h('span', {}), field(t('incomeTo'), end)];
      const update = () => {
        const isSingle = once.value === 'yes';
        startName.textContent = t(isSingle ? 'incomeMonth' : 'incomeFrom');
        endField.hidden = isSingle;
        end.querySelector('input').disabled = isSingle;
      };
      update();
      return [
        section(t('income'), [
          field(t('incomeKind'), kind),
          field(t('description'), h('input', { name: 'name', maxlength: 60, autocomplete: 'off', value: start?.name, placeholder: t('incomeExample') }), 'wide'),
          field(t('amount'), h('input', { name: 'amount', required: true, inputmode: 'decimal', autocomplete: 'off', value: item && formatNumber(item.amount) })),
          field(t('incomeFrequency'), once),
        ], { icon: actionIcon('money', 20) }),
        periodSection(field(startName, dateInput({ type: 'month', name: 'from', required: true, value: item?.from ?? budgetMonth(dateText(now)) })), endField),
        h('p', { class: 'muted form-hint' }, t('incomeHint')),
      ];
    },
    save: (item, { elements }) => change(() => {
      const input = {
        memberId: member.id, kind: elements.kind.value, name: elements.name.value, amount: parseAmount(elements.amount.value),
        once: elements.once.value === 'yes', from: elements.from.value, to: elements.once.value === 'yes' ? null : elements.to.value || null,
      };
      markSent(form);
      return item ? api.updateInHousehold('incomes', item.id, input) : api.addToHousehold('incomes', input);
    }, savedMessage(item, 'income', incomeName({ kind: elements.kind.value, name: elements.name.value.trim() }), related('member', member.name), related('amount', elements.amount.value))),
    remove: (item) => change(() => api.removeFromHousehold('incomes', item.id), removedMessage([incomeName(item), member.name].join(' · '))),
    ...settings,
  });
  return { show, place };
}

const periodText = ({ item, from, to }) => (item.once ? formatMonth(from)
  : [t('incomeSince', { month: formatMonth(from) }), to && t('incomeUntil', { month: formatMonth(to) })].filter(Boolean).join(' '));
const amountText = ({ amount, once }) => (once ? formatMoney(amount) : t('perMonth', { amount: formatMoney(amount) }));

/** Every amount of an income, which can be corrected, and a form for the next one. */
function openIncome(member, line, context) {
  openPopup(context, {
    title: incomeName(line),
    about: member.name,
    icon: actionIcon('money', 22),
    draw: (inside) => {
      const { show, place } = incomeForm(member, inside, { line, id: `income-history-${member.id}`, addLabel: 'addAmount' });
      return [h('div', { class: 'payers' }, h('div', { class: 'payers-head' }, h('h5', {}, t('incomeAmounts')), place),
        h('ul', { class: 'rows' }, line.items.toReversed().map((period) => h('li', { 'data-income': period.item.id },
          h('span', { class: 'grow' }, amountText(period.item), h('span', { class: 'muted' }, ` ${periodText(period)}`)),
          iconButton('edit', 'edit', ({ target }) => show(period.item, target.closest('li')))))))];
    },
  });
}

/** What a member receives apart from the salary, with the total of this year. A click opens the history of each one. */
export function incomePart(member, context) {
  const { state, now } = context;
  const [year, month] = [now.getFullYear(), budgetMonth(dateText(now))];
  const lines = incomeLines(state.household.incomes.filter(({ memberId }) => memberId === member.id));
  const { place } = incomeForm(member, context);
  const values = lines.flatMap((line) => incomeValues(year, line, member.endedOn));
  const chip = (line) => {
    const shown = line.items.findLast(({ from }) => from <= month) ?? line.items[0]; // the one of now, or the first to come
    const isOver = !shown.item.once && shown.to && shown.to < month;
    return h('button', { type: 'button', class: `income-chip${isOver ? ' ended' : ''}`, 'data-tip': periodText(shown), onclick: () => openIncome(member, line, context) },
      actionIcon('money', 18), h('span', {}, incomeName(line)), h('strong', {}, amountText(shown.item)));
  };
  return h('div', { class: 'payers incomes' },
    h('div', { class: 'payers-head' }, h('h5', {}, t('otherIncomes')), h('span', { class: 'part-end' },
      values.some((value) => value !== null) && h('span', { class: 'muted year-part' }, t('incomesOfYear', { amount: formatMoney(sum(values)), year })), place)),
    lines.length ? h('div', { class: 'minis' }, lines.map(chip)) : h('p', { class: 'muted' }, t('nothingYet.incomes')));
}
