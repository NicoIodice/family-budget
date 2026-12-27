import assert from 'node:assert/strict';
import { test } from 'node:test';
import { costTotals, currentKm, fuelSummary, parsePrice, partAlerts, partsOf, totalsByMonth, withDistances } from '../public/js/car.js';

const refuel = (fuel, date, km, more) => ({ carId: 'a', fuel, date, month: date.slice(0, 7), km, price: 1, amount: 10, ...more });

test('the distance counts from the last refuel of the same fuel and car, also across years', () => {
  const refuels = withDistances([
    refuel('petrol', '2030-02-01', 1500), refuel('lpg', '2030-01-05', 1400), refuel('lpg', '2029-12-20', 1000),
    refuel('petrol', '2029-10-01', 700), refuel('lpg', '2030-01-02', 50, { carId: 'b' }), refuel('lpg', '2030-02-01', 1300),
  ]);
  assert.deepEqual(refuels.map(({ km, distance }) => [km, distance]), [[700, null], [1000, null], [50, null], [1400, 400], [1300, -100], [1500, 800]]);
});

test('litres come from the price, and refuels without one stay out of the average', () => {
  const list = withDistances([refuel('lpg', '2030-01-01', 1, { price: 0.924, amount: 34.84 }), refuel('lpg', '2030-01-02', 2, { price: null })]);
  assert.deepEqual(list.map((item) => item.litres), [37.71, null]);
  const [summary] = fuelSummary(list);
  assert.deepEqual([summary.count, summary.litres, summary.amount, summary.price.toFixed(3)], [2, 37.71, 44.84, '0.924']);
  assert.deepEqual(['0,924', ' 1.8 ', ''].map(parsePrice), [0.924, 1.8, null]);
  assert.throws(() => parsePrice('1,2,3'), /invalidPrice/);
});

test('entries count for their budget month, and months without costs are zero until now', () => {
  const costs = [{ month: '2030-02', date: '2030-01-28', amount: 5 }, { month: '2030-02', date: '2030-02-01', amount: 1.5 }, { month: '2031-01', date: '2030-12-26', amount: 9 }];
  assert.deepEqual(totalsByMonth(costs, 2030).slice(0, 3), [null, 6.5, null]);
  assert.deepEqual(costTotals(costs, 2030, 3).slice(0, 4), [0, 6.5, 0, null]);
  assert.equal(costTotals(costs, 2031, 0)[0], 9);
  assert.ok(costTotals(costs, 2029, 12).every((value) => value === null));
});

test('alerts count from the last change of each part', () => {
  const car = { id: 'a', fuels: ['petrol'], limits: { brakes: 9000 } };
  const change = (km, ...parts) => ({ carId: 'a', date: '2030-01-01', km, parts });
  const data = { refuels: [refuel('petrol', '2030-05-01', 114_000)], maintenance: [change(90_000, 'oil', 'shocks'), change(100_000, 'oil', 'brakes'), change(105_100, 'brakes'), change(null)] };
  assert.equal(currentKm('a', data), 114_000);
  assert.equal(currentKm('b', data), null);
  const alerts = Object.fromEntries(partAlerts(car, data).map(({ part, used, status }) => [part, [used, status]]));
  assert.deepEqual([alerts.oil, alerts.brakes, alerts.shocks, alerts.airFilter], [[14_000, 'warning'], [8900, 'warning'], [24_000, 'warning'], [null, null]]);
  data.refuels[0].km = 115_000;
  assert.equal(partAlerts(car, data).find(({ part }) => part === 'oil').status, 'bad');
  assert.ok(!partsOf(car).includes('lpgFilter'));
});
