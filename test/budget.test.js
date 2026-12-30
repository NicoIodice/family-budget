import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  archivableYears, average, billMonth, compareAverages, expenseTotals, itemTotals, missingData, monthlyTotals, yearsToChoose,
  budgetMonth, managedMonth, managedYear, monthsSoFar, monthsToCheck, parseAmount, searchItems,
  sum, summarise, vatOfItems, withConsumption, yearEnd,
} from '../public/js/budget.js';
import { axisTicks, trendTicks } from '../public/js/chart.js';
import { dummyYear } from './helpers/dummy.js';

const line = (...start) => ({ values: [...start, ...Array(12 - start.length).fill(null)] });

test('sum and average ignore empty months but count zeros', () => {
  assert.equal(sum([10, null, 0.1, 0.2]), 10.3);
  assert.equal(average([10, null, 0]), 5);
  assert.equal(average([null, null]), null);
});

test('a month without values stays empty', () => {
  assert.deepEqual(monthlyTotals([line(1, 2), line(3)]).slice(0, 3), [4, 2, null]);
});

test('available money is revenues minus expenses, and can be negative', () => {
  const summary = summarise(dummyYear(2030));
  assert.equal(summary.revenues[0], 1500);
  assert.equal(summary.expenses[0], 950);
  assert.equal(summary.available[0], 550);
  assert.equal(summary.available[3], -455);
});

test('available money is empty when revenues or expenses are missing', () => {
  const { available } = summarise({ revenues: [line(10, 10)], expenses: [line(4)] });
  assert.deepEqual(available.slice(0, 3), [6, null, null]);
});

test('the years to choose have data, are the current one, or are being shown', () => {
  const now = new Date('2030-05-01T12:00:00');
  const list = (folders, year, date = now) => yearsToChoose({ folders, year }, date).map((item) => (item.exists ? item.year : -item.year));
  assert.deepEqual(list([2022, 2028, 2031], 2027), [2031, 2030, -2029, 2028, 2027, -2026, -2025, -2024, -2023, 2022]);
  assert.deepEqual(list([], 2030), [2030, -2029, -2028, -2027, -2026, -2025]);
  assert.deepEqual(list([], 2030, new Date(2030, 11, 25)).slice(0, 3), [2031, 2030, -2029]);
});

test('only years that are over go to the archive, and the last one after it is closed', () => {
  const state = (closedYears) => ({ years: [2028, 2031], expenseYears: [2029, 2030], config: { closedYears } });
  assert.deepEqual(archivableYears(state([]), new Date(2031, 0, 10)), [2029, 2028]);
  assert.deepEqual(archivableYears(state([2030]), new Date(2031, 0, 10)), [2030, 2029, 2028]);
});

test('the axis of the trend is the same above and below zero', () => {
  for (const values of [[], [120, -700], [5000, -5000]]) assert.deepEqual(trendTicks(values), [-5000, -2500, 0, 2500, 5000]);
  assert.deepEqual(trendTicks([100, -5200]), [-10000, -5000, 0, 5000, 10000]);
});

test('chart axis covers the data and includes zero', () => {
  for (const values of [[120, 2600], [-700, 1300], [-50, -10], [0], []]) {
    const ticks = axisTicks(values);
    assert.ok(ticks.includes(0));
    assert.ok(ticks[0] <= Math.min(0, ...values) && ticks.at(-1) >= Math.max(0, ...values));
  }
});

const every = (value) => Array(12).fill(value);

test('an average is good up to last year, a warning up to 5% above, and bad beyond that', () => {
  const status = (value) => compareAverages(every(value), every(100)).status;
  assert.deepEqual([90, 100, 100.01, 105, 105.01].map(status), ['good', 'good', 'warning', 'warning', 'bad']);
  assert.equal(compareAverages(every(110), every(100)).change, 0.1);
  assert.deepEqual(compareAverages(every(5), every(0)), { status: 'bad', previous: 0, months: 12, change: null });
});

test('averages are compared over the months filled in both years', () => {
  const january = [100, ...Array(11).fill(null)];
  assert.deepEqual(compareAverages(january, [100, ...Array(11).fill(10)]), { status: 'good', previous: 100, months: 1, change: 0 });
  assert.equal(compareAverages(january, every(null)), null);
});

test('expenses are totalled per month from purchases or from bills', () => {
  const entries = [{ month: 0, amount: 0.1 }, { month: 0, amount: 0.2 }, { month: 2, amount: 5 }];
  assert.deepEqual(expenseTotals({ entries }).slice(0, 3), [0.3, null, 5]);
  assert.deepEqual(expenseTotals({ months: [{ amount: 3 }, { amount: null }] }), [3, null]);
});

test('typed amounts accept commas, thousands and sums, and refuse the rest', () => {
  const cases = { '12,50': 12.50, '12.50': 12.50, '10,20+5,30': 15.5, '1.234,50': 1234.5, '1\u00a0250,00': 1250, '1,250.00': 1250, '5 €': 5, '-3': -3, ' ': null };
  for (const [text, value] of Object.entries(cases)) assert.equal(parseAmount(text), value, text);
  for (const text of ['90-50', 'abc', '1,2,3', '5+', '1,234']) assert.throws(() => parseAmount(text), /invalidAmount/, text);
});

test('readings count for later months, also across the year', () => {
  assert.equal(billMonth('water', '2030-10-22'), '2030-12');
  assert.equal(billMonth('water', '2030-11-20'), '2031-01');
  assert.equal(billMonth('water', '2030-12-19'), '2031-02');
  assert.equal(billMonth('energy', '2026-10-23'), '2026-11');
  assert.equal(billMonth('energy', '2026-11-04'), '2026-11'); // billed in the same month since then
  assert.equal(billMonth('energy', '2030-12-04'), '2030-12');
});

test('consumption is the difference to the previous reading', () => {
  const water = withConsumption('water', [
    { billMonth: '2031-01', values: { water: 120 } }, { billMonth: '2030-12', values: { water: 107 } },
  ]);
  assert.deepEqual(water.map((reading) => reading.consumption.water), [null, 13]);
  const energy = withConsumption('energy', [
    { billMonth: '2030-01', values: { offPeak: 10, peak: 10, mid: 10, gas: null } },
    { billMonth: '2030-02', values: { offPeak: 20, peak: 15, mid: 11, gas: 5 } },
  ]);
  assert.deepEqual(energy[1].consumption, { electricity: 16, gas: null });
});

test('products are found by word, by month of the budget and by day', () => {
  const item = (name, amount, quantity = null, unit = 'un') => ({ name, amount, quantity, unit, price: null });
  const receipts = [
    { id: 'a', year: 2030, month: 0, date: '2029-12-30', items: [item('Maçã Golden', 2, 1.5, 'kg'), item('Pão', 1, 4)] },
    { id: 'b', year: 2030, month: 2, date: '2030-03-05', items: [item('MACA vermelha', 3, 2, 'kg'), item('Sumo de maçã', 1.5, 1), item('Doce de maçã', 2)] },
    { id: 'c', year: 2030, month: 4, date: null, items: [item('Maçã', 4, 1, 'kg')] },
  ];
  const names = (search) => searchItems(receipts, search).map((found) => found.item.name);
  assert.deepEqual(names({ text: 'maca' }), ['Maçã', 'MACA vermelha', 'Sumo de maçã', 'Doce de maçã', 'Maçã Golden']);
  assert.deepEqual(names({ text: ' golden  MAÇÃ ' }), ['Maçã Golden']);
  assert.deepEqual(names({ text: 'maçã', year: 2029 }), []); // its date is of 2029, but it counts for January 2030
  assert.deepEqual(names({ year: 2030, month: 1, oldestFirst: true }), ['Maçã Golden', 'Pão']);
  assert.equal(names({ oldestFirst: true })[0], 'Maçã Golden');
  assert.deepEqual(names({ text: 'maçã', year: 2030, month: 5 }), ['Maçã']);
  assert.deepEqual(names({ month: 3, day: 5 }).length, 3);
  assert.deepEqual(names({ text: 'maçã', day: 6 }), []);
  assert.deepEqual(itemTotals(searchItems(receipts, { text: 'maçã' })), { amount: 12.5, quantities: { kg: 4.5, un: 1 }, purchases: 3 });
});

test('the VAT of a shopping list is taken out of the amounts, by rate', () => {
  assert.deepEqual(vatOfItems([{ amount: 12.3, vat: 23 }, { amount: 5, vat: 6 }, { amount: 5.6, vat: 6 }, { amount: 4, vat: 0 }, { amount: 9, vat: null }]), [{ rate: 6, amount: 0.6 }, { rate: 23, amount: 2.3 }]);
  assert.deepEqual(vatOfItems([]), []);
});

test('a year can be closed once it is over, and is checked in its last 15 days', () => {
  const state = { years: [2028], expenseYears: [2029], config: { closedYears: [] } };
  const on = (date, change) => yearEnd({ ...state, ...change }, new Date(`${date}T00:00:00`));
  assert.equal(on('2029-12-16'), null);
  assert.deepEqual(on('2029-12-17'), { year: 2029, canClose: false });
  assert.deepEqual(on('2029-12-31'), { year: 2029, canClose: false });
  assert.deepEqual(on('2030-01-01'), { year: 2029, canClose: true });
  assert.equal(on('2030-07-01'), null);
  assert.equal(on('2030-01-01', { config: { closedYears: [2029] } }), null);
  assert.equal(on('2031-01-01'), null);
  assert.deepEqual([2028, 2029, 2030].map((year) => monthsToCheck(year, new Date(2029, 11, 24))), [12, 11, 0]);
  // From the 25th the family manages January, so December is complete.
  assert.deepEqual([2029, 2030].map((year) => monthsToCheck(year, new Date(2029, 11, 25))), [12, 0]);
});

test('missing data: empty months, readings after the first one, and unpaid bills', () => {
  const bills = (bill) => ({ months: Array.from({ length: 12 }, () => ({ ...bill })) });
  const data = {
    year: 2030,
    food: { entries: [0, 1, 2, 3].map((month) => ({ month, amount: 1 })) },
    bills: { 'energy-a': bills({ amount: 1, paid: true }), 'water-a': bills({ amount: 0, paid: false }), 'telecom-a': bills({ amount: 1, paid: true }) },
    readings: { 'water-a': [{ billMonth: '2030-02' }, { billMonth: '2030-04' }] },
  };
  const slot = (kind, active = Array(12).fill(true)) => ({ key: `${kind}-a`, kind, active });
  // The condominium has no values, and starts in April.
  const slots = [slot('energy'), slot('water'), slot('telecom'), slot('condominium', Array.from({ length: 12 }, (_, month) => month >= 3))];
  assert.deepEqual(missingData(data, slots, 2), { amounts: [], readings: [], unpaid: [] });
  data.bills['energy-a'].months[1].paid = false;
  data.bills['telecom-a'].months[2] = { amount: null, paid: false };
  data.food.entries.pop();
  assert.deepEqual(missingData(data, slots, 4), {
    amounts: [{ table: 'food', months: [3] }, { table: 'telecom-a', months: [2] }, { table: 'condominium-a', months: [3] }],
    readings: [{ table: 'water-a', months: [2] }],
    unpaid: [{ table: 'energy-a', months: [1] }],
  });
});

test('from the 25th on, the month being managed is the next one', () => {
  assert.deepEqual(['2030-08-24', '2030-08-25', '2030-09-24', '2030-12-25', '2031-01-01'].map(budgetMonth), ['2030-08', '2030-09', '2030-09', '2031-01', '2031-01']);
  const on = (month, day) => new Date(2030, month - 1, day, 12);
  assert.deepEqual([on(8, 24), on(8, 25), on(9, 24), on(12, 24)].map((now) => managedMonth(2030, now)), [7, 8, 8, 11]);
  assert.deepEqual([2029, 2030, 2031, 2032].map((year) => managedMonth(year, on(12, 25))), [null, null, 0, null]);
  assert.deepEqual([on(12, 24), on(12, 25)].map(managedYear), [2030, 2031]);
  assert.deepEqual([2029, 2030, 2031].map((year) => monthsSoFar(year, on(8, 25))), [12, 9, 0]);
});
