// The full receipt of a purchase in a popup, and the search for an ingredient in every receipt.
import { api } from '../api.js';
import { MONTHS, UNITS, itemTotals, parseAmount, searchItems, sum } from '../budget.js';
import { h } from '../dom.js';
import { errorText, formatCount, formatMoney, formatNumber, formatShortDate, monthName, t } from '../i18n.js';
import { asList, button, field, itemForm } from './forms.js';

const about = (entry) => [entry.date && formatShortDate(entry.date), entry.description].filter(Boolean).join(' · ');
const quantity = (item) => (item.quantity === null ? '–' : `${formatCount(item.quantity)} ${t(`itemUnits.${item.unit}`)}`);
const unitPrice = (item) => item.price ?? (item.quantity ? item.amount / item.quantity : null);

/**
 * Opens the receipt of a purchase. editPurchase is called with the purchase to change its amount or date. In a closed
 * year it can only be read.
 */
export function openReceipt(year, purchase, { change, state }, editPurchase) {
  let entry = purchase;
  const closed = state.config.closedYears.includes(year);
  const dialog = h('dialog', { class: 'receipt', 'aria-labelledby': 'receipt-title' });
  const close = () => dialog.close();

  const save = (items) => change(async () => { entry = await api.saveReceipt(year, entry.id, items); }).then((saved) => saved && draw());

  function draw() {
    const { items } = entry;
    const { form, show } = itemForm({
      id: 'receipt-item',
      addLabel: 'addItem',
      build: (item) => [
        field(t('product'), h('input', { name: 'name', required: true, maxlength: 120, autocomplete: 'off', value: item?.name })),
        field(`${t('quantity')} (${t('optional')})`, h('input', { type: 'number', name: 'quantity', min: 0, step: 'any', value: item?.quantity })),
        field(t('unit'), h('select', { name: 'unit' }, UNITS.map((unit) =>
          h('option', { value: unit, selected: unit === (item?.unit ?? 'un') }, t(`itemUnits.${unit}`))))),
        field(`${t('unitPrice')} (${t('optional')})`, h('input', { name: 'price', autocomplete: 'off', value: item && item.price !== null ? formatNumber(item.price) : null })),
        field(t('amount'), h('input', { name: 'amount', autocomplete: 'off', placeholder: t('calculated'), value: item ? formatNumber(item.amount) : null })),
      ],
      save: (item, { elements }) => {
        try {
          const count = elements.quantity.value === '' ? null : Number(elements.quantity.value);
          const price = parseAmount(elements.price.value);
          const amount = parseAmount(elements.amount.value) ?? (count !== null && price !== null ? sum([count * price]) : null);
          if (amount === null) throw new Error('itemAmountMissing');
          const next = { name: elements.name.value, quantity: count, unit: elements.unit.value, price, amount };
          save(item ? items.map((other) => (other === item ? next : other)) : [...items, next])
            .then(() => dialog.querySelector('form input')?.focus());
        } catch (error) {
          dialog.querySelector('.problem').textContent = errorText(error);
        }
      },
      remove: (item) => save(items.filter((other) => other !== item)),
    });

    const total = sum(items.map((item) => item.amount));
    const difference = sum([entry.amount, -total]);
    dialog.replaceChildren(h('div', {},
      h('div', { class: 'page-head' },
        h('h2', { id: 'receipt-title' }, t('receipt')),
        h('div', { class: 'actions' },
          !closed && button('editPurchase', () => { close(); editPurchase(entry); }),
          button('close', close))),
      h('p', { class: 'muted' }, [about(entry), formatMoney(entry.amount)].filter(Boolean).join(' · ')),
      items.length > 0 && asList(h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': t('receipt') },
        h('table', {},
          h('thead', {}, h('tr', {}, ['product', 'quantity', 'unitPrice', 'amount'].map((key) => h('th', { scope: 'col' }, t(key))))),
          h('tbody', {},
            items.map((item) => h('tr', {},
              h('th', { scope: 'row' }, closed ? item.name : h('button', { type: 'button', class: 'link', 'data-tip': t('edit'), onclick: () => show(item) }, item.name)),
              h('td', {}, quantity(item)), h('td', {}, formatNumber(unitPrice(item))),
              h('td', { class: item.amount < 0 && 'negative' }, formatNumber(item.amount)))),
            h('tr', { class: 'result' }, h('th', { scope: 'row' }, t('allExpenses')), h('td', { colspan: 2 }), h('td', {}, formatNumber(total))))))),
      items.length > 0 && difference !== 0 && h('p', { class: 'status warning' }, t('receiptDifference', { amount: formatMoney(difference) })),
      h('p', { class: 'problem negative', role: 'alert' }),
      !closed && form));
  }

  draw();
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', close);
    dialog.remove();
  });
  dialog.addEventListener('click', ({ target }) => { if (target === dialog) close(); });
  window.addEventListener('hashchange', close);
  document.body.append(dialog);
  dialog.showModal();
}

const SHOWN = 300;
let search = null; // the last search, so that it is still there after a change

/** Finds an ingredient in every receipt, for a year, a month or a day. */
export function searchCard(context, editPurchase) {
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
    field(t('ingredient'), h('input', { id: 'search-text', name: 'text', type: 'search', autocomplete: 'off', value: search?.text })),
    choice('year', t('year'), years.map((year) => [year, year])),
    choice('month', t('month'), MONTHS.map((_, month) => [month + 1, monthName(month, 'long')])),
    choice('day', t('day'), Array.from({ length: 31 }, (_, index) => [index + 1, index + 1])),
    h('div', { class: 'actions' },
      h('button', { class: 'primary' }, t('search')),
      button('clear', () => { search = null; context.show({}); })));
  if (search) run().catch(() => {});

  return h('section', { class: 'card', id: 'search' },
    h('h2', {}, t('searchReceipts')),
    h('p', { class: 'muted' }, t('searchHint')),
    form, results);
}
