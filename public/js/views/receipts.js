// The shopping list of a purchase (the lines of its receipt), to see in a popup or to type with a new purchase, and the search for an ingredient in every receipt.
import { api } from '../api.js';
import { MONTHS, UNITS, VAT_RATES, itemTotals, defaultYear, parseAmount, searchItems, shownMonth, sum, vatOfItems, withoutArchive } from '../budget.js';
import { h } from '../dom.js';
import { errorText, formatCount, formatMoney, formatNumber, formatShortDate, monthName, t } from '../i18n.js';
import { actionIcon } from '../icons.js';
import { showProblem } from '../problems.js';
import { archiveBox, asList, button, field, iconButton, info, itemForm, searchArchive, section } from './forms.js';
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
    part: section(t('receipt'), [h('div', { class: 'full' }, lines, button('addItem', add))], { icon: actionIcon('document', 20), info: t('shoppingHint') }),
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
  return dialog;
}

const SHOWN = 300;

/**
 * Finds what was bought in every receipt. It opens with the products of the month being managed, the newest first, and
 * the title of the date changes the order.
 */
export function openSearch(context, editPurchase) {
  const { state, now } = context;
  const today = defaultYear(state, now);
  const results = h('div', { id: 'search-results', 'aria-live': 'polite' });
  let [receipts, oldestFirst, loads] = [[], false, 0];

  const { archivedYears } = state.config;
  const yearChoices = () => [...new Set([today, ...(archive.checked ? state.expenseYears : withoutArchive(state.expenseYears, state.config))])].sort((a, b) => b - a).map((year) => [year, year]);
  const archive = archiveBox('search-archive', () => {
    const { year } = form.elements;
    const chosen = year.value;
    year.replaceChildren(year.options[0], ...yearChoices().map(([value, text]) => h('option', { value, selected: String(value) === chosen }, text)));
    load();
  });
  const choice = (name, all, list, selected) => field(t(name), h('select', { id: `search-${name}`, name },
    h('option', { value: '' }, t(all)), list.map(([value, text]) => h('option', { value, selected: value === selected }, text))));
  const form = h('form', { class: 'entry-form', id: 'search-form', onsubmit: (event) => event.preventDefault(), oninput: () => draw() },
    field([t('product'), info(t('searchHint'))], h('input', { id: 'search-text', name: 'text', type: 'search', autocomplete: 'off' }), 'wide'),
    choice('year', 'allOptions', yearChoices(), today),
    choice('month', 'allOptions', MONTHS.map((_, month) => [month + 1, monthName(month, 'long')]), (shownMonth(today, now, state.config) ?? 11) + 1),
    choice('day', 'any', Array.from({ length: 31 }, (_, index) => [index + 1, index + 1])),
    archivedYears.length > 0 && h('label', { class: 'check full' }, archive, t('withArchive')));

  function draw() {
    const { elements } = form;
    const number = (name) => (elements[name].value === '' ? null : Number(elements[name].value));
    const found = searchItems(receipts, { text: elements.text.value, year: number('year'), month: number('month'), day: number('day'), oldestFirst });
    const { amount, quantities, purchases } = itemTotals(found);
    const open = ({ year, ...entry }) => openReceipt(year, entry, context, (latest) => { close(); editPurchase(year, latest); })
      .addEventListener('close', () => load()); // its lines may have changed
    const dateTitle = h('button', { type: 'button', class: 'link', 'data-tip': t('changeOrder'), onclick: () => {
      oldestFirst = !oldestFirst;
      draw();
      results.querySelector('thead button').focus();
    } }, t('purchaseDate'));
    results.replaceChildren(found.length === 0 ? h('p', { class: 'muted' }, t('nothingFound'), searchArchive(archive, state.config)) : h('div', {},
      h('p', { class: 'found' }, h('strong', {}, formatMoney(amount)), ' · ',
        t('foundIn', { items: formatCount(found.length), purchases: formatCount(purchases) }),
        Object.entries(quantities).map(([unit, value]) => ` · ${formatCount(value)} ${t(`itemUnits.${unit}`)}`)),
      asList(h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': t('searchReceipts') },
        h('table', {},
          h('thead', {}, h('tr', {}, ['product', 'purchaseDate', 'description', 'quantity', 'unitPrice', 'amount'].map((key) => (key === 'purchaseDate'
            ? h('th', { scope: 'col', 'aria-sort': oldestFirst ? 'ascending' : 'descending' }, dateTitle) : h('th', { scope: 'col' }, t(key)))))),
          h('tbody', {}, found.slice(0, SHOWN).map(({ receipt, item }) => h('tr', {},
            h('th', { scope: 'row' }, h('button', { type: 'button', class: 'link', 'data-tip': t('seeReceipt'), onclick: () => open(receipt) }, item.name)),
            h('td', {}, receipt.date ? formatShortDate(receipt.date) : `${monthName(receipt.month)} ${receipt.year}`),
            h('td', {}, receipt.description || '–'),
            h('td', {}, quantity(item)), h('td', {}, formatNumber(unitPrice(item))), h('td', {}, formatNumber(item.amount)))))))),
      found.length > SHOWN && h('p', { class: 'muted' }, t('onlyFirst', { shown: SHOWN }))));
  }
  const load = (current = (loads += 1)) => api.receipts({ archive: archive.checked }).then((list) => {
    if (current !== loads) return; // the archive was chosen or left in the meantime
    receipts = list;
    draw();
  })
    .catch((error) => results.replaceChildren(h('p', { class: 'negative' }, errorText(error))));

  const { close } = openFrame({ id: 'search', title: t('searchReceipts'), icon: actionIcon('search', 22), size: 'wide' },
    form, results);
  form.elements.text.focus();
  load();
}
