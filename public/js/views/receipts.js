// The shopping list of a purchase (the lines of its receipt), to see in a popup or to type with a new purchase, and the search for an ingredient in every receipt.
import { api } from '../api.js';
import { MONTHS, UNITS, VAT_RATES, itemTotals, parseAmount, searchItems, sum, vatOfItems } from '../budget.js';
import { h } from '../dom.js';
import { errorText, formatCount, formatMoney, formatNumber, formatShortDate, monthName, t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { showProblem } from '../problems.js';
import { asList, button, field, fold, iconButton, itemForm, section } from './forms.js';
import { openFrame } from './popup.js';

const about = (entry) => [entry.date && formatShortDate(entry.date), entry.description].filter(Boolean).join(' · ');
const quantity = (item) => (item.quantity === null ? '–' : `${formatCount(item.quantity)} ${t(`itemUnits.${item.unit}`)}`);
const unitPrice = (item) => item.price ?? (item.quantity ? item.amount / item.quantity : null);

const percent = (rate) => `${formatCount(rate)}%`;

/** The fields of a line. Their names are not those of the purchase, because both can be in the same form. */
const itemFields = (item, { required = false } = {}) => [
  field(t('product'), h('input', { name: 'itemName', required, maxlength: 120, autocomplete: 'off', value: item?.name }), 'wide'),
  field(t('quantity'), h('input', { type: 'number', name: 'itemQuantity', min: 0, step: 'any', value: item?.quantity })),
  field(t('unit'), h('select', { name: 'itemUnit' }, UNITS.map((unit) =>
    h('option', { value: unit, selected: unit === (item?.unit ?? 'un') }, t(`itemUnits.${unit}`))))),
  field(t('unitPrice'), h('input', { name: 'itemPrice', autocomplete: 'off', value: item && item.price !== null ? formatNumber(item.price) : null })),
  field(t('vat'), h('select', { name: 'itemVat' }, h('option', { value: '' }, '–'), [...new Set([...VAT_RATES, item?.vat ?? VAT_RATES[0]])].map((rate) =>
    h('option', { value: rate, selected: rate === item?.vat }, percent(rate))))),
  field(t('amount'), h('input', { name: 'itemAmount', autocomplete: 'off', placeholder: t('calculated'), value: item ? formatNumber(item.amount) : null })),
];

/** The line typed in the fields inside an element. The amount can come from the quantity and the price. */
function readItem(element) {
  const value = (name) => element.querySelector(`[name="${name}"]`).value.trim();
  const count = value('itemQuantity') === '' ? null : Number(value('itemQuantity'));
  const price = parseAmount(value('itemPrice'));
  const amount = parseAmount(value('itemAmount')) ?? (count !== null && price !== null ? sum([count * price]) : null);
  if (amount === null) throw new Error('itemAmountMissing');
  return { name: value('itemName'), quantity: count, unit: value('itemUnit'), price, vat: value('itemVat') === '' ? null : Number(value('itemVat')), amount };
}

/**
 * The shopping list of a purchase that is being typed: { part, read, total }. Lines left empty do not count. onchange() is
 * called when the list changes, and total() is null while there is nothing in it.
 */
export function shoppingList(onchange) {
  const lines = h('div', { class: 'item-lines' });
  const typed = () => [...lines.children].filter((line) => [...line.querySelectorAll('input')].some(({ value }) => value.trim() !== ''));
  const add = () => {
    const line = h('div', { class: 'item-line', role: 'group', 'aria-label': t('product') }, h('div', { class: 'fields' }, itemFields()),
      iconButton('remove', 'removeItem', () => { line.remove(); onchange(); }));
    lines.append(line);
    line.querySelector('input').focus();
  };
  lines.addEventListener('input', ({ target }) => {
    const line = target.closest('.item-line');
    const [quantity, price, amount] = ['itemQuantity', 'itemPrice', 'itemAmount'].map((name) => line.querySelector(`[name="${name}"]`));
    let result = null;
    try {
      result = quantity.value && price.value ? sum([Number(quantity.value) * parseAmount(price.value)]) : null;
    } catch { /* it is still being typed */ }
    amount.placeholder = result === null ? t('calculated') : formatNumber(result);
    onchange();
  });
  lines.addEventListener('keydown', (event) => { // the whole purchase is not saved in the middle of its list
    if (event.key !== 'Enter' || !event.target.matches('input')) return;
    event.preventDefault();
    add();
  });
  return {
    part: section(t('receipt'), [h('p', { class: 'muted full' }, t('shoppingHint')), h('div', { class: 'full' }, lines, button('addItem', add))], { icon: actionIcon('document', 20) }),
    read: () => typed().map((line) => {
      const item = readItem(line);
      if (!item.name) throw new Error('invalidItems');
      return item;
    }),
    total() {
      const amounts = typed().flatMap((line) => {
        try {
          return [readItem(line).amount];
        } catch {
          return []; // it is still being typed
        }
      });
      return amounts.length ? sum(amounts) : null;
    },
  };
}

/** What is wrong between a purchase and its list, or nothing. */
export const differenceText = (amount, total) => (sum([amount, -total]) === 0 ? null : t('receiptDifference', { amount: formatMoney(sum([amount, -total])) }));

/**
 * Opens the shopping list of a purchase. editPurchase is called with the purchase to change its amount or date. In a closed
 * year it can only be read.
 */
export function openReceipt(year, purchase, { change, state }, editPurchase) {
  let entry = purchase;
  const closed = state.config.closedYears.includes(year);
  const { dialog, body, close } = openFrame({
    id: 'receipt', title: t('receipt'), about: [about(entry), formatMoney(entry.amount)].filter(Boolean).join(' · '), icon: actionIcon('basket', 22), size: 'wide',
    tools: !closed && iconButton('edit', 'editPurchase', () => { close(); editPurchase(entry); }),
  });

  const save = (items) => change(async () => { entry = await api.saveReceipt(year, entry.id, items); }).then((saved) => saved && draw());

  function draw() {
    const { items } = entry;
    const { show, place } = itemForm({
      id: 'receipt-item',
      addLabel: 'addItem',
      alwaysOpen: true,
      build: (item) => itemFields(item, { required: true }),
      save: (item, form) => {
        try {
          const next = readItem(form);
          return save(item ? items.map((other) => (other === item ? next : other)) : [...items, next])
            .then(() => dialog.querySelector('form input')?.focus());
        } catch (error) {
          showProblem(dialog, error);
          return false;
        }
      },
      remove: (item) => save(items.filter((other) => other !== item)),
    });

    const total = sum(items.map((item) => item.amount));
    const difference = items.length > 0 && differenceText(entry.amount, total);
    const vat = vatOfItems(items);
    body.replaceChildren(...[
      difference && h('p', { class: 'status warning' }, difference),
      !items.length && h('p', { class: 'muted' }, t('noItems')),
      items.length > 0 && asList(h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': t('receipt') },
        h('table', {},
          h('thead', {}, h('tr', {}, ['product', 'quantity', 'unitPrice', 'vat', 'amount'].map((key) => h('th', { scope: 'col' }, t(key))))),
          h('tbody', {},
            items.map((item) => h('tr', {},
              h('th', { scope: 'row' }, closed ? item.name : h('button', { type: 'button', class: 'link', 'data-tip': t('edit'), onclick: ({ target }) => show(item, target.closest('tr')) }, item.name)),
              h('td', {}, quantity(item)), h('td', {}, formatNumber(unitPrice(item))), h('td', {}, (item.vat ?? null) === null ? '–' : percent(item.vat)),
              h('td', { class: item.amount < 0 && 'negative' }, formatNumber(item.amount)))),
            h('tr', { class: 'result' }, h('th', { scope: 'row' }, t('allExpenses')), h('td', { colspan: 3 }), h('td', {}, formatNumber(total))))))),
      vat.length > 0 && h('p', { class: 'muted vat-included' }, `${t('vatIncluded')}: `, vat.map(({ rate, amount }) => `${percent(rate)} ${formatMoney(amount)}`).join(' · ')),
      !closed && place,
    ].filter(Boolean));
  }

  draw();
}

const SHOWN = 300;
let search = null; // the last search, so that it is still there after a change

/** Finds an ingredient in every receipt, for a year, a month or a day. */
export function searchPart(context, editPurchase) {
  const results = h('div', { id: 'search-results' });

  async function run() {
    const receipts = await api.receipts();
    const found = searchItems(receipts, search);
    const { amount, quantities, purchases } = itemTotals(found);
    const open = ({ year, ...entry }) => openReceipt(year, entry, context, (latest) => editPurchase(year, latest));
    results.replaceChildren(found.length === 0 ? h('p', { class: 'muted' }, t('nothingFound')) : h('div', {},
      h('p', { class: 'found' }, h('strong', {}, formatMoney(amount)), ' · ',
        t('foundIn', { items: formatCount(found.length), purchases: formatCount(purchases) }),
        Object.entries(quantities).map(([unit, value]) => ` · ${formatCount(value)} ${t(`itemUnits.${unit}`)}`)),
      asList(h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': t('searchReceipts') },
        h('table', {},
          h('thead', {}, h('tr', {}, ['product', 'purchaseDate', 'description', 'quantity', 'unitPrice', 'amount'].map((key) => h('th', { scope: 'col' }, t(key))))),
          h('tbody', {}, found.slice(0, SHOWN).map(({ receipt, item }) => h('tr', {},
            h('th', { scope: 'row' }, h('button', { type: 'button', class: 'link', 'data-tip': t('seeReceipt'), onclick: () => open(receipt) }, item.name)),
            h('td', {}, receipt.date ? formatShortDate(receipt.date) : `${monthName(receipt.month)} ${receipt.year}`),
            h('td', {}, receipt.description || '–'),
            h('td', {}, quantity(item)), h('td', {}, formatNumber(unitPrice(item))), h('td', {}, formatNumber(item.amount)))))))),
      found.length > SHOWN && h('p', { class: 'muted' }, t('onlyFirst', { shown: SHOWN }))));
  }

  const { state } = context;
  const years = [...new Set(state.expenseYears.flatMap((year) => [year, year - 1]))].sort((a, b) => b - a);
  const choice = (name, label, options) => field(label, h('select', { id: `search-${name}`, name },
    h('option', { value: '' }, t('any')),
    options.map(([value, text]) => h('option', { value, selected: search?.[name] === value }, text))));
  const number = (value) => (value === '' ? null : Number(value));
  const submit = (event) => {
    event.preventDefault();
    const { text, year, month, day } = event.target.elements;
    search = { text: text.value, year: number(year.value), month: number(month.value), day: number(day.value) };
    run().catch((error) => results.replaceChildren(h('p', { class: 'negative' }, errorText(error))));
  };
  const form = h('form', { class: 'entry-form', id: 'search-form', onsubmit: submit },
    field(t('ingredient'), h('input', { id: 'search-text', name: 'text', type: 'search', autocomplete: 'off', value: search?.text }), 'wide'),
    choice('year', t('year'), years.map((year) => [year, year])),
    choice('month', t('month'), MONTHS.map((_, month) => [month + 1, monthName(month, 'long')])),
    choice('day', t('day'), Array.from({ length: 31 }, (_, index) => [index + 1, index + 1])),
    h('div', { class: 'actions' },
      h('button', { class: 'primary' }, t('search')),
      button('clear', () => { search = null; context.show({}); })));
  if (search) run().catch(() => {});

  return fold('search', { id: 'search', icon: actionIcon('search', 22), title: t('searchReceipts'), level: 'h3' },
    h('p', { class: 'muted' }, t('searchHint')),
    form, results);
}
