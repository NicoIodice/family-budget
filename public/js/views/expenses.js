import { api } from '../api.js';
import {
  METERS, MONTHS, average, billMonth, compareAmounts, compareAverages, expenseTotals, monthlyTotals,
  monthsSoFar, parseAmount, shownMonth, sum, withoutArchive,
} from '../budget.js';
import { costTotals, entriesByMonth, inYear, monthsInUse, totalsByMonth } from '../car.js';
import { foodCharges, isCharged } from '../charges.js';
import { barChart } from '../chart.js';
import { h } from '../dom.js';
import { BILL_KINDS, billSlots, carsOf, emptyBills, houseOf, mainHouseIn, withDefined } from '../household.js';
import {
  formatCount, formatMonth, formatMoney, formatNumber, formatPercent, formatRate, formatShortDate, monthName, t,
} from '../i18n.js';
import { actionIcon, personIcon } from '../icons.js';
import { isMemberIn, usualPayer } from '../members.js';
import { tariffsOf, withEstimates, withPeriods } from '../tariffs.js';
import { dateInput } from '../popups.js';
import { amountCell } from './car.js';
import { dateText, sharesText } from './charges.js';
import { button, field, heading, iconButton, info, itemForm, markSent, section, todo } from './forms.js';
import { differenceText, openReceipt, openSearch, shoppingList } from './receipts.js';
import { related, removedMessage, savedMessage } from './messages.js';
import { askConfirm } from './popup.js';

// The two car lines are filled in on the Car page.
const CAR_LINES = ['fuel', 'carCosts'];
/** The charge that each line is about. */
const CHARGE_OF_LINE = { food: 'food', fuel: 'refuels', carCosts: 'maintenance' };
const tableName = (table) => t(`expenseTables.${table}`);

/** The name of a bill: "Water · Company", with the member it belongs to, or the house when there are several. */
export const slotName = ({ kind, providers, house, member, phone }, withHouse) =>
  [t(`billKinds.${kind}`), phone, providers.join(' / '), member?.name ?? (withHouse && house.name)].filter(Boolean).join(' · ');
/** The bill in whose card another one is: a phone, and its insurance, are lines of the contract of the house they are related to. */
const cardOf = (slot, slots) => slots.find(({ key }) => key === slot.partOf) ?? slot;
const billsOf = (data, { key }) => data.bills[key] ?? emptyBills();

/** The months, total and average columns are the same in every table. The years are only compared in the charts. */
function tableTools({ year, currentMonth }) {
  const now = (month) => (month === currentMonth ? 'now' : null);

  const badge = ({ status, change }) => h('span', { class: `status ${status}`, 'data-tip': t(`statuses.${status}`) },
    change === null ? t(`statuses.${status}`) : `${{ good: '✓', warning: '!', bad: '▲' }[status]} ${formatPercent(change)}`);

  return {
    currentMonth,
    badge,
    table: (title, ...rows) => h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': title },
      h('table', { class: 'expenses' },
        h('thead', {}, h('tr', {},
          h('th', { scope: 'col' }, title),
          MONTHS.map((_, month) => h('th', { scope: 'col', class: now(month) }, monthName(month))),
          [t('total'), t('average')].map((text) => h('th', { scope: 'col', class: 'total' }, text)))),
        h('tbody', {}, rows))),

    /** A row with one cell per month and nothing in the last columns. */
    row: (name, cells, className) => h('tr', { class: className },
      h('th', { scope: 'row' }, name),
      cells.map((cell, month) => h('td', { class: now(month) }, cell)),
      h('td', { colspan: 2 })),

    totals: (name, values, { cells = values.map(formatNumber), className = 'result', id } = {}) =>
      h('tr', { class: className, id },
        h('th', { scope: 'row' }, name),
        cells.map((cell, month) => h('td', { class: now(month) }, cell)),
        h('td', { class: 'total' }, values.some((value) => value !== null) ? formatNumber(sum(values)) : '–'),
        h('td', { class: 'total' }, formatNumber(average(values)))),
    year,
  };
}

/**
 * The lines of the page: food and the two of the car, when they are in "shown", and one per kind of bill, which adds the houses shown and what is in their cards.
 * { id, name, target, valuesOf(data) }, where target is the card with the detail.
 */
function expenseLines(slots, shown, car, now) {
  const carLine = {
    fuel: ({ year }) => ({ values: totalsByMonth(car.refuels, year), entries: entriesByMonth(car.refuels, year) }),
    carCosts: ({ year }) => ({ values: costTotals(car.maintenance, year, monthsInUse(car.cars, year, monthsSoFar(year, now))), entries: entriesByMonth(car.maintenance, year) }),
  };
  return [
    ...(shown.includes('food') ? [{ id: 'food', name: tableName('food'), target: 'food', valuesOf: (data) => ({ values: expenseTotals(data.food) }) }] : []),
    ...CAR_LINES.filter((id) => shown.includes(id)).map((id) => ({ id, name: tableName(id), target: 'car', valuesOf: carLine[id] })),
    ...BILL_KINDS.flatMap((kind) => {
      const own = slots.filter((slot) => slot.kind === kind && cardOf(slot, slots) === slot);
      if (!own.length) return [];
      const all = slots.filter((slot) => own.includes(cardOf(slot, slots)));
      return [{
        id: kind, name: own.length > 1 ? t(`billKinds.${kind}`) : slotName(own[0]), target: own[0].key,
        valuesOf: (data) => ({ values: monthlyTotals(all.map((slot) => ({ values: expenseTotals(billsOf(data, slot)) }))) }),
      }];
    }),
  ];
}

/**
 * What was typed in a year and what is defined in the profile, as lines of the overview: { id, name, values, planned },
 * where planned says which months have an amount that is only defined. A line without any amount is left out.
 */
export async function expensesOfYear(year, { state, now, closing }) {
  const { houses, contracts, amounts, loans } = closing ?? state.household;
  const [data, saved] = await Promise.all([api.expenses(year), api.car()]);
  const car = closing ? { ...saved, cars: closing.cars } : saved;
  const slots = billSlots(year, { houses, contracts, amounts, loans, members: (closing ?? state.config).members }, data);
  const { data: filled, planned } = withDefined(data, slots);
  return expenseLines(slots, Object.keys(CHARGE_OF_LINE), car, now)
    .map(({ id, name, valuesOf }) => ({
      id, name, values: valuesOf(filled).values,
      planned: MONTHS.map((_, month) => slots.some((slot) => cardOf(slot, slots).kind === id && planned[slot.key][month])),
    }))
    .filter(({ values }) => values.some(Boolean));
}

const lineCells = ({ values, entries }) => values.map((value, month) => (entries ? amountCell(value, entries[month]) : formatNumber(value)));

function summaryCard(tools, lines, current) {
  return h('section', { class: 'card', id: 'summary' },
    h('h2', {}, t('summary')),
    tools.table(t('expenses'),
      lines.map(({ name, target }, index) => tools.totals(h('a', { href: '#/monthly', onclick: (event) => {
        event.preventDefault();
        document.getElementById(target).scrollIntoView({ behavior: 'smooth' });
      } }, name), current[index].values, { className: null, cells: lineCells(current[index]) })),
      tools.totals(t('allExpenses'), monthlyTotals(current))));
}


let editPurchase = null; // opens a purchase in the form of the page being shown

function foodCard(tools, context, data, now) {
  const { change, state, closing } = context;
  const { houses } = state.household;
  const { members } = closing ?? state.config;
  const { year } = tools;
  const charged = foodCharges(year, (closing ?? state.household).charges);
  const ofMonth = (month) => charged[month];
  const receipt = (entry) => openReceipt(year, entry, context, (latest) => editPurchase(latest));
  const currentMonth = shownMonth(year, now, state.config) ?? (year <= now.getFullYear() ? 11 : 0);
  const last = state.lastPurchase; // to add several in a row
  const defaultMonth = last?.year === year ? last.month : currentMonth;

  let list = null; // the shopping list of a new purchase
  const { form, show, place } = itemForm({
    id: 'food',
    wide: true,
    icon: actionIcon('basket', 22),
    addLabel: 'addPurchase',
    editTitle: 'editPurchase',
    build: (entry) => {
      const amount = h('input', { id: 'food-amount', name: 'amount', inputmode: 'text', autocomplete: 'off', required: true, value: entry ? formatNumber(entry.amount) : null, oninput: () => compare() });
      const note = h('p', { class: 'status warning full', role: 'status', hidden: true });
      // The amount can be left to the list. When both are there, the difference is shown.
      const compare = () => {
        const total = list?.total() ?? null;
        amount.required = total === null;
        amount.placeholder = total === null ? '' : formatNumber(total);
        let text = null;
        try {
          const typed = parseAmount(amount.value);
          text = total !== null && typed !== null ? differenceText(typed, total) : null;
        } catch { /* it is still being typed */ }
        note.textContent = text ?? '';
        note.hidden = !text;
      };
      list = entry ? null : shoppingList(compare);
      // Without anybody chosen, it is divided as the charge of its month.
      const month = entry?.month ?? defaultMonth;
      const nameCharge = (chosen) => { byCharge.textContent = ofMonth(chosen) ? t('byCharge', { names: sharesText(ofMonth(chosen).shares, members) }) : t('nobody'); };
      const byCharge = h('option', { value: '' });
      nameCharge(month);
      return [
        section(t('formSections.purchase'), [field(t('amount'), amount),
        field(t('month'), h('select', { name: 'month', onchange: ({ target }) => nameCharge(Number(target.value)) }, MONTHS.map((_, item) =>
          h('option', { value: item, selected: item === month }, monthName(item, 'long'))))),
        field(t('date'), dateInput({ type: 'date', name: 'date', value: entry?.date })),
        field(t('description'), h('input', { name: 'description', maxlength: 80, value: entry?.description }), 'wide'),
          entry && button('seeReceipt', ({ target }) => { target.closest('dialog').close(); receipt(entry); }), note,
        ], { icon: actionIcon('basket', 20) }),
        list?.part,
        section(t('formSections.who'), [...(members.length > 0 ? [field(t('paidBy'), h('select', { name: 'payerId' },
          (ofMonth(month) || (entry && !entry.payerId)) && byCharge,
          members.filter((member) => isMemberIn(member, year) || member.id === entry?.payerId).map((member) => h('option', { value: member.id, selected: member.id === (entry || ofMonth(month) ? entry?.payerId : usualPayer(members)) }, member.name))))] : []),
        ...(houses.length > 1 ? [field(t('house'), h('select', { name: 'houseId' }, houses.map((house) =>
          h('option', { value: house.id, selected: house.id === (entry ? houseOf(entry, houses, tools.year) : state.houseId ?? mainHouseIn(houses, tools.year, tools.currentMonth ?? 11).id) }, house.name))))] : []),
        ], { icon: personIcon(20) }),
      ];
    },
    save: (entry, { elements }) => change(() => {
      const items = list?.read() ?? [];
      const amount = parseAmount(elements.amount.value) ?? (items.length ? sum(items.map((item) => item.amount)) : null);
      if (amount === null) throw new Error('invalidAmount');
      const input = { amount, month: Number(elements.month.value), date: elements.date.value || null, description: elements.description.value,
        houseId: elements.houseId?.value ?? entry?.houseId ?? mainHouseIn(houses, tools.year, Number(elements.month.value))?.id ?? null,
        payerId: elements.payerId?.value || null };
      state.lastPurchase = { year, month: input.month };
      markSent(form);
      return entry ? api.updateFood(year, entry.id, input) : api.addFood(year, { ...input, items });
    }, savedMessage(entry, 'food', [elements.description.value, elements.amount.value || elements.amount.placeholder].filter(Boolean).join(' · '),
      related('paidBy', elements.payerId?.selectedOptions[0]?.textContent), related('house', elements.houseId?.selectedOptions[0]?.textContent))),
    remove: (entry) => change(() => api.removeFood(year, entry.id), removedMessage([entry.description, formatMoney(entry.amount)].filter(Boolean).join(' · '))),
  });

  editPurchase = show;

  const byMonth = MONTHS.map((_, month) => data.food.entries.filter((entry) => entry.month === month));
  const rows = Array.from({ length: Math.max(0, ...byMonth.map((entries) => entries.length)) }, (_, index) =>
    tools.row(h('span', { class: 'muted' }, t('purchase', { number: index + 1 })), byMonth.map((entries) => {
      const entry = entries[index];
      const about = entry && [entry.date && formatShortDate(entry.date), entry.description, members.find(({ id }) => id === entry.payerId)?.name].filter(Boolean).join(' · ');
      if (!entry) return null;
      const lines = entry.items.length;
      if (closing && !lines) return h('span', about ? { class: 'has-tip', tabindex: '0', 'data-tip': about } : {}, formatNumber(entry.amount));
      return h('button', {
        type: 'button',
        class: lines ? 'cell opens-list has-receipt' : 'cell opens-list',
        'data-tip': [about, t(lines ? 'seeReceipt' : 'addReceipt')].filter(Boolean).join(' · '),
        onclick: () => receipt(entry),
      }, formatNumber(entry.amount));
    })));

  return h('section', { class: 'card', id: 'food' },
    h('div', { class: 'page-head' }, heading('h2', tableName('food'), { class: 'grow', info: !closing && t('foodHint') }), iconButton('search', 'searchReceipts', () => openSearch(context, async (entryYear, entry) => {
      if (entryYear !== year) await context.selectYear(entryYear);
      editPurchase(entry);
    }))),
    !closing && place,
    tools.table(tableName('food'), rows, tools.totals(t('allExpenses'), expenseTotals(data.food))));
}

/** The sums of the car, only to read. Each line opens the card where its entries are. */
function carCard(tools, lines, current, { openCard }) {
  const place = { fuel: 'refuels', carCosts: 'maintenance' };
  const link = (id) => h('button', { type: 'button', class: 'link', 'data-tip': t('openCar'), onclick: () => openCard('car', place[id]) }, tableName(id));
  const shown = CAR_LINES.filter((id) => lines.some((line) => line.id === id));
  const now = shown.map((id) => current[lines.findIndex((line) => line.id === id)]);
  return h('section', { class: 'card', id: 'car' },
    h('div', { class: 'page-head' }, heading('h2', t('tabs.car'), { class: 'grow', info: t('carLinesHint') }), iconButton('open', 'openCar', () => openCard('car', null))),
    tools.table(t('tabs.car'),
      shown.map((line, index) => tools.totals(link(line), now[index].values, { className: null, cells: lineCells(now[index]) })),
      tools.totals(t('allExpenses'), monthlyTotals(now), {
        cells: lineCells({ values: monthlyTotals(now), entries: MONTHS.map((_, month) => now.flatMap((line) => line.entries[month])) }),
      })));
}

/** Every line of an estimate, to compare with the lines of the real bill. */
function estimateDetails({ estimate, billMonth: month }, onclose) {
  const period = (line) => `${formatShortDate(line.from)} – ${formatShortDate(line.to)}`;
  return h('div', { class: 'details' },
    h('div', { class: 'page-head' },
      h('h3', {}, t('estimateOf', { month: formatMonth(month) })),
      h('button', { type: 'button', onclick: onclose }, t('close'))),
    estimate.bills.map((bill) => h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': t(`supplies.${bill.supply}`) },
      h('table', {},
        h('thead', {}, h('tr', {}, [t(`supplies.${bill.supply}`), t('period'), t('quantity'), t('price'), t('vat'), t('amount')]
          .map((text) => h('th', { scope: 'col' }, text)))),
        h('tbody', {},
          bill.lines.map((line) => h('tr', {},
            h('th', { scope: 'row' }, t(`tariffFields.${bill.supply}.${line.item}`).replace(/ \(.*\)$/, '')),
            [period(line), `${formatRate(line.quantity)} ${t(`units.${line.unit}`)}`, formatRate(line.price), line.vat ? `${line.vat}%` : '–', formatNumber(line.amount)]
              .map((text) => h('td', {}, text)))),
          bill.vat.map((vat) => h('tr', {},
            h('th', { scope: 'row' }, `${t('vat')} ${vat.rate}%`), h('td', { colspan: 4 }, formatNumber(vat.base)), h('td', {}, formatNumber(vat.amount)))),
          h('tr', { class: 'result' },
            h('th', { scope: 'row' }, t('allExpenses')), h('td', { colspan: 4 }), h('td', {}, formatMoney(bill.total))))))));
}

/** The readings of a meter: a form, the rows for the table, and a note about those that count for the next year. */
function meterParts({ key, kind, house }, tools, { change, selectYear, show: showPage, closing }, data, tariffs) {
  const { fields, optional, uses } = METERS[kind];
  const own = tariffsOf(tariffs, house.id);
  const readings = closing ? closing.readings[key] ?? [] : withEstimates(kind, data.readings[key] ?? [], own);
  const months = MONTHS.map((_, month) =>
    readings.find((reading) => reading.billMonth === `${tools.year}-${String(month + 1).padStart(2, '0')}`));

  const about = [t(`billKinds.${kind}`), house.name].join(' · ');
  const { form, show, place } = itemForm({
    id: key,
    addLabel: 'addReading',
    icon: actionIcon('gauge', 22),
    about,
    build: (reading) => {
      return [
        field(t('readingDate'), dateInput({
          type: 'date', name: 'date', required: true, value: reading?.date,
          onchange: ({ target }) => { if (!reading && target.value) target.form.elements.billMonth.value = billMonth(kind, target.value); },
        })),
        fields.map((name) => field(t(`meterFields.${name}`), h('input', {
          type: 'number', name, min: 0, step: 'any', required: !optional.includes(name), value: reading?.values[name],
        }))),
        field(t('countsFor'), dateInput({ type: 'month', name: 'billMonth', required: true, value: reading?.billMonth })),
      ].flat();
    },
    save: (reading, { elements }) => change(() => {
      const values = Object.fromEntries(fields.map((name) =>
        [name, elements[name].value === '' ? null : Number(elements[name].value)]));
      const input = { houseId: house.id, date: elements.date.value, billMonth: elements.billMonth.value, values };
      markSent(form);
      return reading ? api.updateReading(kind, reading.id, input) : api.addReading(kind, input);
    }, savedMessage(reading, 'reading', about, related('countsFor', formatMonth(elements.billMonth.value)))),
    remove: (reading) => change(() => api.removeReading(kind, reading.id), removedMessage(about)),
  });

  const details = h('div', { id: `${key}-details` });
  const showDetails = (reading) => details.replaceChildren(...(reading ? [estimateDetails(reading, () => showDetails())] : []));
  const bills = billsOf(data, { key }).months;
  const difference = (reading, month) => {
    if (!reading?.estimate || bills[month].amount === null) return null;
    const value = bills[month].amount - reading.estimate.total;
    return h('span', { class: `status ${compareAmounts(bills[month].amount, reading.estimate.total).status}` },
      `${value > 0 ? '+' : ''}${formatNumber(value)}`);
  };

  const amount = (value) => h('span', { class: value < 0 && 'negative' }, formatCount(value));
  const used = Object.keys(uses).map((supply) => {
    const periods = withPeriods(own[supply]).filter(({ from, to }) => from <= `${tools.year}-12-31` && (!to || to >= `${tools.year}-01-01`));
    return `${t(`supplies.${supply}`)}: ${periods.map(({ from, provider }) => [provider, t('since', { date: formatShortDate(from) })].filter(Boolean).join(' ')).join(', ') || t('none')}`;
  }).join(' · ');
  const upcoming = readings.filter((reading) =>
    Number(reading.date.slice(0, 4)) === tools.year && Number(reading.billMonth.slice(0, 4)) > tools.year);

  return {
    form: !closing && place,
    tariffs: !closing && h('p', { class: 'muted used-tariffs' }, `${t('tariffsUsed')} ${used}. `,
      h('a', { href: '#/tariffs', onclick: () => showPage({ tariffHouse: house.id }) }, t('seeTariffs'))),
    rows: [
      tools.row(t('readingDate'), months.map((reading) => reading && (closing ? formatShortDate(reading.date) : h('button', {
        type: 'button', class: 'cell', 'data-tip': t('edit'), onclick: () => show(reading),
      }, formatShortDate(reading.date))))),
      fields.map((name) => tools.row(t(`meterFields.${name}`), months.map((reading) => reading && formatCount(reading.values[name])))),
      Object.keys(uses).map((use) => tools.row(t(`consumptions.${use}`), months.map((reading) => reading && amount(reading.consumption[use])))),
    ],
    estimates: [
      tools.row(t('estimated'), months.map((reading) => reading?.estimate && (closing ? formatNumber(reading.estimate.total) : h('button', {
        type: 'button', class: 'cell', 'data-tip': t('seeCalculation'), onclick: () => showDetails(reading),
      }, formatNumber(reading.estimate.total))))),
      tools.row(t('difference'), months.map(difference)),
    ],
    details,
    missing: !closing && readings.slice(1).some((reading) => months.includes(reading) && !reading.estimate)
      && todo(t('estimateMissing'), { detail: t('estimateDetails'), action: h('a', { href: '#/tariffs' }, t('tabs.tariffs')) }),
    note: upcoming.length > 0 && h('ul', { class: 'upcoming muted' }, upcoming.map((reading) => h('li', {},
      t('nextYear', { date: formatShortDate(reading.date), month: formatMonth(reading.billMonth) }), ' ',
      Object.entries(reading.consumption).filter(([, value]) => value !== null)
        .map(([use, value]) => `${t(`consumptions.${use}`)}: ${formatCount(value)}`).join(' · '),
      reading.estimate && ` · ${t('estimated')}: ${formatMoney(reading.estimate.total)}`, ' ',
      h('button', { type: 'button', class: 'link', onclick: () => selectYear(Number(reading.billMonth.slice(0, 4))) },
        reading.billMonth.slice(0, 4))))),
  };
}

/** The rows of one bill: what there is to pay, what is defined in the profile, until when, and whether it is paid. */
function billRows(slot, name, tools, context, data) {
  const { change, closing } = context;
  const { key, kind, placeId } = slot;
  const { months } = billsOf(data, slot);

  const amountCell = (bill, month) => (closing ? formatNumber(bill.amount) : h('input', {
    id: `${key}-${month}`,
    class: 'cell',
    autocomplete: 'off',
    'aria-label': `${name}, ${monthName(month, 'long')}`,
    value: bill.amount === null ? null : formatNumber(bill.amount),
    onchange: ({ target }) => change(() => {
      const amount = parseAmount(target.value);
      target.defaultValue = target.value;
      return api.updateBill(tools.year, kind, placeId, month, { amount });
    }),
  }));
  /** The rent or condominium defined for a month, which a click writes in an empty month. */
  const definedCell = (amount, month) => amount !== null && (closing || months[month].amount !== null ? formatNumber(amount) : h('button', {
    type: 'button', id: `${key}-defined-${month}`, class: 'cell use', 'data-tip': t('useAmount'), 'aria-label': `${t('useAmount')}: ${name}, ${monthName(month, 'long')}`,
    onclick: () => change(() => api.updateBill(tools.year, kind, placeId, month, { amount })),
  }, formatNumber(amount)));
  // The last day to pay counts too.
  const isLate = (month) => Boolean(slot.due?.[month]) && slot.due[month] < dateText(context.now) && !months[month].paid;
  const dueCell = (date, month) => date && h('span', { class: isLate(month) && 'negative' }, formatShortDate(date));
  const paidText = (bill, month) => t(bill.paid ? 'paid' : isLate(month) ? 'late' : 'unpaid');
  /** Taking the mark away can be a mistake, so it is asked first. */
  const setPaid = async (box, month) => {
    const paid = box.checked;
    box.checked = true; // it stays until the answer
    if (!paid && !await askConfirm({ title: t('confirmUnpaid'), about: `${name} · ${monthName(month, 'long')}`, text: t('confirmUnpaidHint'), action: t('markUnpaid'), icon: 'warning' })) return;
    if (!await change(() => api.updateBill(tools.year, kind, placeId, month, { paid }))) box.checked = !paid;
  };
  const paidCell = (bill, month) => bill.amount !== null && (closing ? h('span', { class: `status ${bill.paid ? 'good' : 'bad'}` }, paidText(bill, month))
    : h('label', { class: `paid-box${isLate(month) ? ' late' : ''}`, 'data-tip': paidText(bill, month) }, h('input', {
      type: 'checkbox', id: `${key}-paid-${month}`, checked: bill.paid, 'aria-label': `${t('paid')}: ${name}, ${monthName(month, 'long')}`,
      onchange: ({ target }) => setPaid(target, month),
    })));

  return {
    amounts: (label, options) => tools.totals(label, expenseTotals({ months }), { cells: months.map(amountCell), ...options }),
    defined: slot.expected.some((amount) => amount !== null) && tools.row(t('definedAmount'), slot.expected.map(definedCell)),
    /** Whether an amount that is defined is not in its month yet. */
    isToFill: months.some(({ amount }, month) => amount === null && slot.expected[month] !== null),
    hasAmount: months.some(({ amount }) => amount !== null),
    due: slot.due?.some(Boolean) && tools.row(t('payUntil'), slot.due.map(dueCell)),
    paid: tools.row(t('paidQuestion'), months.map(paidCell)),
  };
}

/** The card of a bill. With others in it, such as the phones of a contract of the house, each one has its lines and the total comes at the end. */
function billCard(slot, others, tools, context, data, tariffs) {
  const { state, closing } = context;
  const { key, kind } = slot;
  const name = slotName(slot, (closing ?? state.household).houses.length > 1 && !state.houseId);
  const meter = Object.hasOwn(METERS, kind) && meterParts(slot, tools, context, data, tariffs);
  const rows = billRows(slot, name, tools, context, data);
  if (others.length) {
    const linesOf = (item, label, id) => {
      const line = billRows(item, slotName(item), tools, context, data);
      return [line.amounts(label, { className: 'bill-line', id }), line.isToFill && line.defined, line.due, line.hasAmount && line.paid];
    };
    return h('section', { class: 'card', id: key },
      heading('h2', name, { info: !closing && t('billHint') }),
      tools.table(name,
        linesOf(slot, slotName({ ...slot, member: null, house: null })),
        others.map((item) => linesOf(item, slotName({ ...item, providers: [] }), item.key)),
        tools.totals(t('allExpenses'), monthlyTotals([slot, ...others].map((item) => ({ values: expenseTotals(billsOf(data, item)) }))))));
  }

  return h('section', { class: 'card', id: key },
    heading('h2', name, { info: !closing && t('billHint') }),
    meter && [meter.missing, meter.tariffs, meter.form],
    tools.table(name,
      meter && meter.rows,
      rows.amounts(t('amountToPay')),
      meter && meter.estimates,
      rows.defined, rows.due, rows.paid),
    meter && [meter.details, meter.note]);
}

/** One chart per expense, with the average of each year and how they compare. */
function chartCards(tools, lines, current, before, compareYear) {
  const card = (id, title, values, previousValues) => {
    const filled = (list) => list.some((value) => value !== null);
    const result = compareAverages(values, previousValues);
    const series = [
      { name: tools.year, values, average: average(values), className: 'current' },
      { name: compareYear, values: previousValues, average: result?.previous ?? average(previousValues), className: 'compared' },
    ].filter((item, index) => index === 0 || filled(item.values));
    return h('section', { class: 'card', id: `chart-${id}` },
      h('div', { class: 'page-head' },
        h('h2', {}, title),
        filled(values) && h('p', {}, h('span', { class: 'muted' }, `${t('total')}: `), h('strong', {}, formatMoney(sum(values)))),
        result && tools.badge(result)),
      filled(values) || filled(previousValues)
        ? barChart(title, series, tools.currentMonth)
        : h('p', { class: 'muted' }, t('noChart', { year: tools.year })));
  };
  return [
    h('p', { class: 'muted' }, t('comparedWith', { year: compareYear }), info(t('comparisonHint', { year: compareYear }))),
    h('div', { class: 'charts' },
      card('summary', t('expenses'), monthlyTotals(current), monthlyTotals(before)),
      lines.map(({ id, name }, index) => card(id, name, current[index].values, before[index].values))),
  ];
}

/** Without a house there are no bills to type, so it says where to add one. */
const firstHouseCard = () => h('section', { class: 'card', id: 'first-house' }, h('h2', {}, t('firstHouse')),
  h('p', { class: 'muted' }, t('firstHouseHint'), ' ', h('a', { href: '#/profile' }, t('openProfile'))));

/** Only what belongs to the house chosen: its purchases, and the cars of who lives there. */
function forHouse(house, houses, { data, previous, car }) {
  if (!house) return { data, previous, car };
  const own = (year) => ({ ...year, food: { entries: year.food.entries.filter((entry) => houseOf(entry, houses, year.year) === house.id) } });
  const ids = carsOf(house, car.cars).map(({ id }) => id);
  const ofCars = (entries) => entries.filter((entry) => ids.includes(entry.carId));
  return {
    data: own(data), previous: own(previous),
    car: { cars: car.cars.filter(({ id }) => ids.includes(id)), refuels: ofCars(car.refuels), maintenance: ofCars(car.maintenance) },
  };
}

export async function expensesView(context) {
  const { state, now, show, closing } = context;
  const { houses, contracts, amounts, loans } = closing ?? state.household;
  const { members } = closing ?? state.config;
  const house = houses.length > 1 ? houses.find((item) => item.id === state.houseId) : null;
  state.houseId = house?.id ?? null; // the house may have been removed
  const { year } = state;
  const compareYear = state.compareYear ?? year - 1;
  const [allData, allPrevious, tariffs, savedCars] = await Promise.all([api.expenses(year), api.expenses(compareYear), api.tariffs(), api.car()]);
  const allCars = closing ? { ...savedCars, cars: closing.cars } : savedCars;
  const { data, previous, car } = forHouse(house, houses, { data: allData, previous: allPrevious, car: allCars });
  const shown = house ? [house] : houses;
  // With one house, the phones are those of who lives in it and those in its contract.
  const slots = billSlots(year, { houses: shown, contracts, amounts, loans, members }, data, previous)
    .filter(({ member, partOf }) => !house || !member || house.residents.includes(member.id) || partOf?.endsWith(`-${house.id}`));
  // A vehicle that left the family is only here in the years when it was used, or that have costs of it.
  // The food comes with the first member, and the fuel and the maintenance with a vehicle. What was already typed is never hidden.
  const hasData = { food: data.food.entries.length > 0, fuel: inYear(car.refuels, year).length > 0, carCosts: inYear(car.maintenance, year).length > 0 };
  const visible = Object.entries(CHARGE_OF_LINE).filter(([id, kind]) => hasData[id] || isCharged(kind, year, { members, cars: car.cars })).map(([id]) => id);
  const lines = expenseLines(slots, visible, car, now);
  const [current, before] = [data, previous].map((list) => lines.map((line) => line.valuesOf(list)));
  const compareYears = [...new Set([...withoutArchive([...state.expenseYears, year - 1], state.config), compareYear])].filter((item) => item !== year).sort((a, b) => b - a);
  const tools = tableTools({ year, currentMonth: shownMonth(year, now, state.config) });

  return h('div', {},
    h('div', { class: 'page-head' },
      h('h1', {}, t('tabs.monthly')),
      h('div', { class: 'segmented', role: 'group', 'aria-label': t('showAs') }, ['tables', 'charts'].map((name) => h('button', {
        type: 'button', id: `show-${name}`, 'aria-pressed': String(name === state.expensesAs), onclick: () => show({ expensesAs: name }),
      }, t(name)))),
      houses.length > 1 && field(t('house'), h('select', { id: 'house', onchange: ({ target }) => show({ houseId: target.value || null }) },
        h('option', { value: '' }, t('allHouses')), houses.map((item) => h('option', { value: item.id, selected: item === house }, item.name)))),
      state.expensesAs === 'charts' && field(t('compareWith'), h('select', { id: 'compare-year', onchange: ({ target }) => show({ compareYear: Number(target.value) }) },
        compareYears.map((item) => h('option', { value: item, selected: item === compareYear }, item))))),
    state.expensesAs === 'charts' ? chartCards(tools, lines, current, before, compareYear) : [
      !shown.length && firstHouseCard(),
      summaryCard(tools, lines, current),
      visible.includes('food') && foodCard(tools, context, data, now),
      CAR_LINES.some((id) => visible.includes(id)) && carCard(tools, lines, current, context),
      slots.filter((slot) => cardOf(slot, slots) === slot).map((slot) => billCard(slot, slots.filter((other) => other !== slot && cardOf(other, slots) === slot), tools, context, data, tariffs)),
    ]);
}
