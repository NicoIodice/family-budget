import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateBill, priceChange, tariffOn, tariffsOf, withEstimates, withPeriods } from '../public/js/tariffs.js';
import { dummyTariff } from './helpers/dummy.js';

const amounts = (bill, item) => bill.lines.filter((line) => line.item === item).map((line) => line.amount);
const quantities = (bill, item) => bill.lines.filter((line) => line.item === item).map((line) => line.quantity);

test('a tariff ends on the day before the next one starts', () => {
  const periods = withPeriods([dummyTariff('water', '2030-03-01'), dummyTariff('water', '2029-01-01')]);
  assert.deepEqual(periods.map(({ from, to }) => [from, to]), [['2029-01-01', '2030-02-28'], ['2030-03-01', null]]);
});

test('the tariff in force is the last one that started', () => {
  const periods = withPeriods([dummyTariff('water', '2030-03-01'), dummyTariff('water', '2029-01-01')]);
  const on = (day) => tariffOn(periods, day)?.from;
  assert.deepEqual(['2028-05-01', '2030-02-28', '2030-03-01', '2031-01-01'].map(on), ['2029-01-01', '2029-01-01', '2030-03-01', '2030-03-01']);
  assert.equal(tariffOn([], '2030-01-01'), null);
});

test('water: tiers follow the days, and only the water part has VAT', () => {
  // 30 days, 20 m³. Water: 3 + 5×0.5 + 10×1 + 5×2 + 20×0.1 = 27.5. Sewage: 3 + 10 + 2 = 15. Waste: the same.
  const bill = calculateBill('water', [dummyTariff('water', '2030-01-01')], { from: '2030-04-01', to: '2030-05-01', used: 20 });
  assert.equal(bill.days, 30);
  assert.deepEqual(bill.vat, [{ rate: 6, base: 27.5, amount: 1.65 }]);
  assert.equal(bill.total, 59.15);

  const longer = calculateBill('water', [dummyTariff('water', '2030-01-01')], { from: '2030-01-01', to: '2030-02-03', used: 13 });
  assert.deepEqual([quantities(longer, 'waterTier1'), quantities(longer, 'waterTier2')], [[5.5], [7.5]]);
});

test('water: without a price above the second tier, the second tier is used', () => {
  const tariff = dummyTariff('water', '2030-01-01');
  tariff.values.waterTier3 = null;
  const bill = calculateBill('water', [tariff], { from: '2030-04-01', to: '2030-05-01', used: 20 });
  assert.deepEqual(amounts(bill, 'waterTier3'), [5]);
});

test('electricity: discount, and reduced VAT for the first kWh', () => {
  // 30 days, 250 kWh. 6%: 200×0.2 = 40 - 4 = 36, and audiovisual 0.9863×3 = 2.96.
  // 23%: 50×0.2 = 10 - 1 = 9; power 9 - 0.9 = 8.1; access 6 - 0.6 = 5.4; DGEG 0.1; tax 0.25.
  const bill = calculateBill('electricity', [dummyTariff('electricity', '2030-01-01')], { from: '2030-04-01', to: '2030-05-01', used: 250 });
  assert.deepEqual(bill.vat, [{ rate: 6, base: 38.96, amount: 2.34 }, { rate: 23, base: 22.85, amount: 5.26 }]);
  assert.equal(bill.total, 69.41);
});

test('gas: m³ become kWh', () => {
  // 30 days, 20 m³ = 220 kWh. 23%: 22 - 2.2; fixed 6 - 0.6; tax 2.2; subsoil 2.2 + 0.3 = 29.9. 6%: access 3 - 0.3.
  const bill = calculateBill('gas', [dummyTariff('gas', '2030-01-01')], { from: '2030-04-01', to: '2030-05-01', used: 20 });
  assert.deepEqual(bill.vat, [{ rate: 6, base: 2.7, amount: 0.16 }, { rate: 23, base: 29.9, amount: 6.88 }]);
  assert.equal(bill.total, 39.64);
});

test('a tariff that changes in the middle splits days and consumption', () => {
  const tariffs = [dummyTariff('electricity', '2030-04-22', 2), dummyTariff('electricity', '2030-01-01')];
  const bill = calculateBill('electricity', tariffs, { from: '2030-04-01', to: '2030-05-01', used: 90 });
  assert.deepEqual(quantities(bill, 'powerDay'), [20, 10]);
  assert.deepEqual(quantities(bill, 'energy'), [60, 30]);
  assert.deepEqual(amounts(bill, 'energy'), [10.8, 10.8]);
  assert.deepEqual([bill.lines[0].from, bill.lines[0].to, bill.lines.at(-1).to], ['2030-04-02', '2030-04-21', '2030-05-01']);
});

test('a bill that cannot be calculated is null', () => {
  const tariffs = [dummyTariff('water', '2030-04-10')];
  const period = { from: '2030-04-09', to: '2030-05-01', used: 5 };
  assert.ok(calculateBill('water', tariffs, period));
  assert.equal(calculateBill('water', tariffs, { ...period, from: '2030-04-08' }), null);
  assert.equal(calculateBill('water', [], period), null);
  assert.equal(calculateBill('water', tariffs, { ...period, used: null }), null);
  assert.equal(calculateBill('water', tariffs, { ...period, used: -1 }), null);
  assert.equal(calculateBill('water', tariffs, { ...period, to: period.from }), null);
  assert.ok(calculateBill('water', tariffs, { ...period, used: 0 }).total > 0);
});

test('estimates of a joint bill add electricity and gas, and need both', () => {
  const tariffs = { electricity: [dummyTariff('electricity', '2030-01-01')], gas: [dummyTariff('gas', '2030-01-01')] };
  const reading = (id, date, billMonth, mid, gas) => ({ id, date, billMonth, values: { offPeak: 0, peak: 0, mid, gas } });
  const list = withEstimates('energy', [
    reading('a', '2030-04-01', '2030-04', 100, 10), reading('b', '2030-05-01', '2030-05', 350, 30), reading('c', '2030-06-01', '2030-06', 400, null),
  ], tariffs);
  assert.equal(list[0].estimate, null);
  assert.equal(list[1].estimate.total, 109.05);
  assert.equal(list[2].estimate, null);
});

test('a house only uses its own tariffs', () => {
  const [waiting, own] = [{ id: 'w' }, { id: 'o', houseId: 'a' }];
  assert.deepEqual(tariffsOf({ water: [waiting, own], gas: [waiting] }, 'a'), { water: [own], gas: [] });
  assert.deepEqual(tariffsOf({ water: [waiting, own] }, null), { water: [waiting] });
});

test('price changes', () => {
  assert.equal(priceChange(110, 100), 0.1);
  assert.equal(priceChange(1, null), null);
  assert.equal(priceChange(null, 1), null);
  assert.equal(priceChange(1, 0), null);
});
