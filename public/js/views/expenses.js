import { api } from '../api.js';
import {
  EXPENSE_TABLES, METERS, MONTHS, average, billMonth, compareAverages, expenseTotals, monthlyTotals, parseAmount, sum,
  withConsumption,
} from '../budget.js';
import { h } from '../dom.js';
import {
  formatCount, formatMonth, formatNumber, formatPercent, formatShortDate, monthName, t,
} from '../i18n.js';

const TABLES = Object.keys(EXPENSE_TABLES);
const tableName = (table) => t(`expenseTables.${table}`);

const button = (key, onclick, className) => h('button', { type: 'button', class: className, onclick }, t(key));
const field = (label, control) => h('label', { class: 'field' }, label, control);

/** Marks what was typed as sent, so that the page does not put it back after saving. */
const markSent = (form) => form.querySelectorAll('input').forEach((input) => { input.defaultValue = input.value; });

/** The months, total, average and comparison columns are the same in every table. */
function tableTools({ year, previousYear, currentMonth }) {
  const now = (month) => (month === currentMonth ? 'now' : null);

  const comparison = (values, previousValues) => {
    const result = compareAverages(values, previousValues);
    if (!result) return [h('td', { class: 'total' }, '–'), h('td', { class: 'muted' }, t('noComparison'))];
    const { status, previous, change } = result;
    return [
      h('td', { class: 'total' }, formatNumber(previous)),
      h('td', {}, h('span', { class: `status ${status}`, title: t(`statuses.${status}`) },
        change === null ? t(`statuses.${status}`) : `${{ good: '✓', warning: '!', bad: '▲' }[status]} ${formatPercent(change)}`)),
    ];
  };

  return {
    now,
    table: (title, ...rows) => h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': title },
      h('table', { class: 'expenses' },
        h('thead', {}, h('tr', {},
          h('th', { scope: 'col' }, title),
          MONTHS.map((_, month) => h('th', { scope: 'col', class: now(month) }, monthName(month))),
          [t('total'), t('average'), t('previousAverage', { year: previousYear }), t('comparison', { year: previousYear })]
            .map((text) => h('th', { scope: 'col', class: 'total' }, text)))),
        h('tbody', {}, rows))),

    /** A row with one cell per month and nothing in the last columns. */
    row: (name, cells, className) => h('tr', { class: className },
      h('th', { scope: 'row' }, name),
      cells.map((cell, month) => h('td', { class: now(month) }, cell)),
      h('td', { colspan: 4 })),

    totals: (name, values, previousValues, { cells = values.map(formatNumber), className = 'result' } = {}) =>
      h('tr', { class: className },
        h('th', { scope: 'row' }, name),
        cells.map((cell, month) => h('td', { class: now(month) }, cell)),
        h('td', { class: 'total' }, values.some((value) => value !== null) ? formatNumber(sum(values)) : '–'),
        h('td', { class: 'total' }, formatNumber(average(values))),
        comparison(values, previousValues)),
    year,
  };
}

function summaryCard(tools, data, previous, previousYear) {
  const lines = (source) => TABLES.map((table) => ({ values: expenseTotals(source[table]) }));
  const [current, before] = [lines(data), lines(previous)];
  return h('section', { class: 'card', id: 'summary' },
    h('h2', {}, t('summary')),
    h('p', { class: 'muted' }, t('comparisonHint', { year: previousYear })),
    tools.table(t('expenses'),
      TABLES.map((table, index) => tools.totals(h('a', { href: '#/monthly', onclick: (event) => {
        event.preventDefault();
        document.getElementById(table).scrollIntoView({ behavior: 'smooth' });
      } }, tableName(table)), current[index].values, before[index].values, { className: null })),
      tools.totals(t('allExpenses'), monthlyTotals(current), monthlyTotals(before))));
}

/** A form that adds an item, or edits the one passed to show(). */
function itemForm({ id, build, save, remove, addLabel }) {
  const form = h('form', { class: 'entry-form', id: `${id}-form` });
  const show = (item) => {
    form.onsubmit = (event) => {
      event.preventDefault();
      save(item, form);
    };
    form.replaceChildren(...build(item, form), h('div', { class: 'actions' },
      h('button', { class: 'primary' }, t(item ? 'save' : addLabel)),
      item && button('cancel', () => show()),
      item && button('remove', () => remove(item), 'danger')));
    form.classList.toggle('editing', Boolean(item));
    if (item) form.querySelector('input').focus();
  };
  show();
  return { form, show };
}

let lastMonth = null; // the month of the last purchase, to add several in a row

function foodCard(tools, { change }, data, previous, now) {
  const { year } = tools;
  const defaultMonth = lastMonth ?? now.getMonth();

  const { form, show } = itemForm({
    id: 'food',
    addLabel: 'add',
    build: (entry) => [
      field(t('amount'), h('input', { id: 'food-amount', name: 'amount', inputmode: 'text', autocomplete: 'off', required: true, value: entry ? formatNumber(entry.amount) : null })),
      field(t('month'), h('select', { name: 'month' }, MONTHS.map((_, month) =>
        h('option', { value: month, selected: month === (entry?.month ?? defaultMonth) }, monthName(month, 'long'))))),
      field(`${t('date')} (${t('optional')})`, h('input', { type: 'date', name: 'date', value: entry?.date })),
      field(`${t('description')} (${t('optional')})`, h('input', { name: 'description', maxlength: 80, value: entry?.description })),
    ],
    save: (entry, { elements }) => change(() => {
      const amount = parseAmount(elements.amount.value);
      if (amount === null) throw new Error('invalidAmount');
      const input = { amount, month: Number(elements.month.value), date: elements.date.value || null, description: elements.description.value };
      lastMonth = input.month;
      markSent(form);
      return entry ? api.updateFood(year, entry.id, input) : api.addFood(year, input);
    }).then((saved) => saved && document.getElementById('food-amount')?.focus()),
    remove: (entry) => change(() => api.removeFood(year, entry.id)),
  });

  const byMonth = MONTHS.map((_, month) => data.food.entries.filter((entry) => entry.month === month));
  const rows = Array.from({ length: Math.max(0, ...byMonth.map((entries) => entries.length)) }, (_, index) =>
    tools.row(h('span', { class: 'muted' }, t('purchase', { number: index + 1 })), byMonth.map((entries) => {
      const entry = entries[index];
      const about = entry && [entry.date && formatShortDate(entry.date), entry.description].filter(Boolean).join(' · ');
      return entry && h('button', { type: 'button', class: 'cell', title: about || null, onclick: () => show(entry) }, formatNumber(entry.amount));
    })));

  return h('section', { class: 'card', id: 'food' },
    h('h2', {}, tableName('food')),
    h('p', { class: 'muted' }, t('foodHint')),
    form,
    tools.table(tableName('food'), rows, tools.totals(t('allExpenses'), expenseTotals(data.food), expenseTotals(previous.food))));
}

function fuelCard(tools) {
  const empty = MONTHS.map(() => null);
  return h('section', { class: 'card', id: 'fuel' },
    h('h2', {}, tableName('fuel')),
    h('p', { class: 'muted' }, t('fuelHint')),
    tools.table(tableName('fuel'), tools.totals(t('allExpenses'), empty, empty)));
}

/** The readings of a meter: a form, the rows for the table, and a note about those that count for the next year. */
function meterParts(meter, tools, { change, selectExpenseYear }, data) {
  const { fields, optional, uses } = METERS[meter];
  const readings = withConsumption(meter, data.readings[meter]);
  const months = MONTHS.map((_, month) =>
    readings.find((reading) => reading.billMonth === `${tools.year}-${String(month + 1).padStart(2, '0')}`));

  const { form, show } = itemForm({
    id: meter,
    addLabel: 'addReading',
    build: (reading) => {
      const month = h('input', { type: 'month', name: 'billMonth', required: true, value: reading?.billMonth });
      return [
        field(t('readingDate'), h('input', {
          type: 'date', name: 'date', required: true, value: reading?.date,
          onchange: ({ target }) => { if (!reading && target.value) month.value = billMonth(meter, target.value); },
        })),
        fields.map((name) => field(t(`meterFields.${name}`), h('input', {
          type: 'number', name, min: 0, step: 'any', required: !optional.includes(name), value: reading?.values[name],
        }))),
        field(t('countsFor'), month),
      ].flat();
    },
    save: (reading, { elements }) => change(() => {
      const values = Object.fromEntries(fields.map((name) =>
        [name, elements[name].value === '' ? null : Number(elements[name].value)]));
      const input = { date: elements.date.value, billMonth: elements.billMonth.value, values };
      markSent(form);
      return reading ? api.updateReading(meter, reading.id, input) : api.addReading(meter, input);
    }),
    remove: (reading) => change(() => api.removeReading(meter, reading.id)),
  });

  const amount = (value) => h('span', { class: value < 0 && 'negative' }, formatCount(value));
  const upcoming = readings.filter((reading) =>
    Number(reading.date.slice(0, 4)) === tools.year && Number(reading.billMonth.slice(0, 4)) > tools.year);

  return {
    form,
    rows: [
      tools.row(t('readingDate'), months.map((reading) => reading && h('button', {
        type: 'button', class: 'cell', title: t('edit'), onclick: () => show(reading),
      }, formatShortDate(reading.date)))),
      fields.map((name) => tools.row(t(`meterFields.${name}`), months.map((reading) => reading && formatCount(reading.values[name])))),
      Object.keys(uses).map((use) => tools.row(t(`consumptions.${use}`), months.map((reading) => reading && amount(reading.consumption[use])))),
    ],
    note: upcoming.length > 0 && h('ul', { class: 'upcoming muted' }, upcoming.map((reading) => h('li', {},
      t('nextYear', { date: formatShortDate(reading.date), month: formatMonth(reading.billMonth) }), ' ',
      Object.entries(reading.consumption).filter(([, value]) => value !== null)
        .map(([use, value]) => `${t(`consumptions.${use}`)}: ${formatCount(value)}`).join(' · '), ' ',
      h('button', { type: 'button', class: 'link', onclick: () => selectExpenseYear(Number(reading.billMonth.slice(0, 4))) },
        reading.billMonth.slice(0, 4))))),
  };
}

function billCard(table, tools, context, data, previous) {
  const { change } = context;
  const { months } = data[table];
  const meter = Object.hasOwn(METERS, table) && meterParts(table, tools, context, data);

  const amountCell = (bill, month) => h('input', {
    id: `${table}-${month}`,
    class: 'cell',
    autocomplete: 'off',
    'aria-label': `${tableName(table)}, ${monthName(month, 'long')}`,
    value: bill.amount === null ? null : formatNumber(bill.amount),
    onchange: ({ target }) => change(() => {
      const amount = parseAmount(target.value);
      target.defaultValue = target.value;
      return api.updateBill(tools.year, table, month, { amount });
    }),
  });
  const paidCell = (bill, month) => bill.amount !== null && h('button', {
    type: 'button',
    id: `${table}-paid-${month}`,
    class: `status ${bill.paid ? 'good' : 'bad'}`,
    'aria-pressed': String(bill.paid),
    'aria-label': `${t('paid')}: ${tableName(table)}, ${monthName(month, 'long')}`,
    onclick: () => change(() => api.updateBill(tools.year, table, month, { paid: !bill.paid })),
  }, t(bill.paid ? 'paid' : 'unpaid'));

  return h('section', { class: 'card', id: table },
    h('h2', {}, tableName(table)),
    h('p', { class: 'muted' }, t('billHint')),
    meter && meter.form,
    tools.table(tableName(table),
      meter && meter.rows,
      tools.totals(t('amountToPay'), expenseTotals(data[table]), expenseTotals(previous[table]), { cells: months.map(amountCell) }),
      tools.row(t('paidQuestion'), months.map(paidCell))),
    meter && meter.note);
}

export async function expensesView(context) {
  const { state, now, selectExpenseYear } = context;
  const year = state.expenseYear;
  const previousYear = year - 1;
  const [data, previous] = await Promise.all([api.expenses(year), api.expenses(previousYear)]);
  const years = [...new Set([...state.years, ...state.expenseYears, now.getFullYear(), year])].sort((a, b) => b - a);
  const tools = tableTools({ year, previousYear, currentMonth: year === now.getFullYear() ? now.getMonth() : null });

  return h('div', {},
    h('div', { class: 'page-head' },
      h('h1', {}, t('tabs.monthly')),
      h('label', { class: 'field' }, t('year'),
        h('select', { id: 'expense-year', onchange: (event) => selectExpenseYear(Number(event.target.value)) },
          years.map((item) => h('option', { value: item, selected: item === year }, item))))),
    summaryCard(tools, data, previous, previousYear),
    foodCard(tools, context, data, previous, now),
    fuelCard(tools),
    TABLES.filter((table) => EXPENSE_TABLES[table] === 'bills').map((table) => billCard(table, tools, context, data, previous)));
}
