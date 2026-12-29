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
import { field, fold, iconButton, itemForm, markSent, options, section } from './forms.js';
import { related, removedMessage, savedMessage } from './messages.js';
import { openPopup } from './popup.js';

export const incomeName = ({ kind, name, once, occasional = once }) => (kind === 'freelance' ? [t(occasional ? 'occasionalReceipts' : 'incomeKinds.freelance'), name].filter(Boolean).join(' · ') : name || t(`incomeKinds.${kind}`));

const amountField = (item, label = 'amount') => field(t(label), h('input', { name: 'amount', required: true, inputmode: 'decimal', autocomplete: 'off', value: item && formatNumber(item.amount) }));
const monthInput = (item, now) => dateInput({ type: 'month', name: 'from', required: true, value: item?.from ?? budgetMonth(dateText(now)) });

/** What the forms of an income do after they are filled in. "read" gives what depends on the form. */
const saving = (member, { change }, read) => ({
  save: (item, form) => {
    const input = { memberId: member.id, name: form.elements.name.value, amount: parseAmount(form.elements.amount.value), from: form.elements.from.value, ...read(form.elements) };
    return change(() => {
      markSent(form);
      return item ? api.updateInHousehold('incomes', item.id, input) : api.addToHousehold('incomes', input);
    }, savedMessage(item, 'income', incomeName({ ...input, name: input.name.trim() }), related('member', member.name), related('amount', form.elements.amount.value)));
  },
  remove: (item) => change(() => api.removeFromHousehold('incomes', item.id), removedMessage([incomeName(item), member.name].join(' · '))),
});

/** The form of an income. With a line, the next amount of that one is added, so its kind and name are already there. */
function incomeForm(member, context, { line, ...settings } = {}) {
  const { now } = context;
  return itemForm({
    id: `income-${member.id}`,
    icon: actionIcon('money', 22),
    addLabel: 'addIncome',
    addIcon: 'add',
    about: member.name,
    nameOf: incomeName,
    build: (item) => {
      const start = item ?? line;
      // What the company pays is in the salary, and the green receipts have their own place. The others can have a pension with both bonuses.
      const kinds = INCOME_KINDS.filter((value) => value === start?.kind || !['freelance', ...SALARY_KINDS].includes(value) || (value.endsWith('Bonus') && !member.occupations.includes('employee')));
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
          amountField(item),
          field(t('incomeFrequency'), once),
        ], { icon: actionIcon('money', 20) }),
        periodSection(field(startName, monthInput(item, now)), endField),
        h('p', { class: 'muted form-hint' }, t('incomeHint')),
      ];
    },
    ...saving(member, context, ({ kind, once, to }) => ({ kind: kind.value, once: once.value === 'yes', to: once.value === 'yes' ? null : to.value || null })),
    ...settings,
  });
}

/** The form of a green receipt: one that is received every month, or an occasional one. */
function receiptForm(member, context, { once = false, line, ...settings } = {}) {
  return itemForm({
    id: `${once ? 'occasional' : 'frequent'}-${member.id}`,
    addLabel: once ? 'addOccasional' : 'addFrequent',
    addIcon: 'add',
    about: member.name,
    nameOf: incomeName,
    build: (item) => [
      section(t(once ? 'occasionalReceipt' : 'frequentReceipt'), [
        field(t('client'), h('input', { name: 'name', maxlength: 60, autocomplete: 'off', value: (item ?? line)?.name, placeholder: t('optional') }), 'wide'),
        amountField(item, once ? 'amount' : 'amountPerMonth'),
        field(t(once ? 'countsInMonth' : 'incomeFrom'), monthInput(item, context.now)),
        !once && field(t('incomeTo'), dateInput({ type: 'month', name: 'to', value: item?.to })),
        h('p', { class: 'muted full' }, t(once ? 'occasionalHint' : 'frequentHint')),
      ], { icon: actionIcon('money', 20) }),
    ],
    ...saving(member, context, ({ to }) => ({ kind: 'freelance', once, to: to?.value || null })),
    ...settings,
  });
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
      const { show, place } = (line.kind === 'freelance' ? receiptForm : incomeForm)(member, inside, { line, id: `income-history-${member.id}`, addLabel: 'addAmount' });
      return [h('div', { class: 'payers' }, h('div', { class: 'payers-head' }, h('h5', {}, t('incomeAmounts')), place),
        h('ul', { class: 'rows' }, line.items.toReversed().map((period) => h('li', { 'data-income': period.item.id },
          h('span', { class: 'grow' }, amountText(period.item), h('span', { class: 'muted' }, ` ${periodText(period)}`)),
          iconButton('edit', 'edit', ({ target }) => show(period.item, target.closest('li')))))))];
    },
  });
}

/** An income with the amount of now, or the first to come. A click opens its history. */
function incomeChip(member, line, context) {
  const month = budgetMonth(dateText(context.now));
  const shown = line.items.findLast(({ from }) => from <= month) ?? line.items[0];
  const isOver = !shown.item.once && shown.to && shown.to < month;
  return h('button', { type: 'button', class: `income-chip${isOver ? ' ended' : ''}`, 'data-tip': periodText(shown), onclick: () => openIncome(member, line, context) },
    actionIcon('money', 18), h('span', {}, line.kind === 'freelance' ? line.name || t('noClient') : incomeName(line)), h('strong', {}, amountText(shown.item)));
}

const linesOf = (member, { state }) => incomeLines(state.household.incomes.filter(({ memberId }) => memberId === member.id));
const chips = (member, lines, context, empty) => (lines.length ? h('div', { class: 'minis' }, lines.map((line) => incomeChip(member, line, context))) : h('p', { class: 'muted' }, t(empty)));

function head(title, member, lines, { now }, place) {
  const year = now.getFullYear();
  const values = lines.flatMap((line) => incomeValues(year, line, member.endedOn));
  return h('div', { class: 'payers-head' }, h('h5', {}, t(title)), h('span', { class: 'part-end' },
    values.some((value) => value !== null) && h('span', { class: 'muted year-part' }, t('incomesOfYear', { amount: formatMoney(sum(values)), year })), place));
}

/** The green receipts of a member: those of every month, and the occasional ones, with the earlier years closed. Nothing for who has none. */
export function receiptsPart(member, context) {
  const lines = linesOf(member, context).filter(({ kind }) => kind === 'freelance');
  if (!lines.length && !member.occupations.includes('freelancer')) return null;
  const [occasional, frequent] = [lines.filter((line) => line.occasional), lines.filter((line) => !line.occasional)];
  const { show, place } = receiptForm(member, context, { once: true });
  const rows = (items) => h('ul', { class: 'rows' }, items.map(({ item }) => h('li', { 'data-receipt': item.id },
    h('span', { class: 'grow' }, formatMoney(item.amount), h('span', { class: 'muted' }, ` ${[formatMonth(item.from), item.name].filter(Boolean).join(' · ')}`)),
    iconButton('edit', 'edit', ({ target }) => show(item, target.closest('li'))))));
  const items = occasional.flatMap((line) => line.items).toReversed();
  const [earlier, recent] = [true, false].map((isEarlier) => items.filter(({ from }) => (from < `${context.now.getFullYear()}-01`) === isEarlier));
  return [
    h('div', { class: 'payers frequent-receipts' }, head('frequentReceipts', member, frequent, context, receiptForm(member, context).place), chips(member, frequent, context, 'noFrequent')),
    h('div', { class: 'payers occasional-receipts' }, head('occasionalReceipts', member, occasional, context, place),
      recent.length ? rows(recent) : h('p', { class: 'muted' }, t('noOccasional')),
      earlier.length > 0 && fold(`receipts-${member.id}`, { icon: actionIcon('calendar', 20), title: t('earlierYears'), end: h('span', { class: 'muted' }, formatMoney(sum(earlier.map(({ item }) => item.amount)))) }, rows(earlier))),
  ];
}

/** What a member receives apart from the salary and the green receipts, with the total of this year. */
export function incomePart(member, context) {
  const lines = linesOf(member, context).filter(({ kind }) => kind !== 'freelance');
  return h('div', { class: 'payers incomes' }, head('otherIncomes', member, lines, context, incomeForm(member, context).place), chips(member, lines, context, 'nothingYet.incomes'));
}
