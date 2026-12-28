import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carProblem, costTotals, currentKm, fuelSummary, fuelsInYear, parsePlate, parsePrice, partAlerts, partsOf, powertrain, refuelFuels, totalsByMonth, withDistances } from '../public/js/car.js';

const refuel = (fuel, date, km, more) => ({ carId: 'a', fuel, date, month: date.slice(0, 7), km, price: 1, amount: 10, ...more });

test('the fuels say what kind of car it is', () => {
  const kind = (...fuels) => powertrain({ fuels });
  assert.deepEqual([kind(), kind('petrol'), kind('electric'), kind('lpg', 'petrol'), kind('petrol', 'electric'), kind('lpg', 'petrol', 'electric')],
    [null, 'petrol', 'electric', 'bifuel', 'hybrid', 'hybrid']);
  assert.equal(powertrain({ fuels: ['diesel', 'electric'], plugIn: true }), 'plugin');
  // Only a car with a plug can be charged.
  assert.deepEqual(refuelFuels({ fuels: ['petrol', 'electric'] }), ['petrol']);
  assert.deepEqual(refuelFuels({ fuels: ['petrol', 'electric'], plugIn: true }), ['petrol', 'electric']);
  const electric = { fuels: ['electric'] };
  assert.ok(!partsOf(electric).includes('oil') && partsOf(electric).includes('brakes'));
});

test('what makes no sense in a car is refused', () => {
  const problem = (change) => carProblem({ year: 2010, fuels: ['petrol'], lpgSince: null, plate: '', ...change }, 2030);
  assert.equal(problem({}), null);
  assert.equal(problem({ year: 2031 }), null);
  for (const [change, code] of [[{ year: 2032 }, 'invalidCarYear'], [{ year: 1900 }, 'invalidCarYear'], [{ fuels: ['petrol', 'diesel'] }, 'petrolAndDiesel'],
    [{ fuels: ['lpg'] }, 'gasNeedsFuel'], [{ fuels: ['electric'], year: 1980 }, 'electricTooOld'], [{ lpgSince: 2009 }, 'invalidLpgYear'],
    [{ plate: 'ABC' }, 'invalidPlate'], [{ plate: 'AA-00-00' }, 'plateTooOld']]) assert.equal(problem(change), code);
  assert.equal(problem({ plate: 'AA-00-AA' }), null); // an older car can have a newer plate
  assert.deepEqual(['aa 00 aa', '00aa00', '00-00-AA', 'AA-00-00', 'A1-00-00'].map((text) => parsePlate(text)?.text), ['AA-00-AA', '00-AA-00', '00-00-AA', 'AA-00-00', undefined]);
});

test('the distance counts from the last refuel of the same fuel and car, also across years', () => {
  const refuels = withDistances([
    refuel('petrol', '2030-02-01', 1500), refuel('lpg', '2030-01-05', 1400), refuel('lpg', '2029-12-20', 1000),
    refuel('petrol', '2029-10-01', 700), refuel('lpg', '2030-01-02', 50, { carId: 'b' }), refuel('lpg', '2030-02-01', 1300),
  ]);
  assert.deepEqual(refuels.map(({ km, distance }) => [km, distance]), [[700, null], [1000, null], [50, null], [1400, 400], [1300, -100], [1500, 800]]);
});

test('LPG counts from the year it was installed', () => {
  const car = { fuels: ['petrol', 'lpg'], lpgSince: 2018 };
  assert.deepEqual([fuelsInYear(car, 2017), fuelsInYear(car, 2018), fuelsInYear({ ...car, lpgSince: null }, 2017)], [['petrol'], ['petrol', 'lpg'], ['petrol', 'lpg']]);
  assert.deepEqual(fuelsInYear({ fuels: ['petrol', 'electric'], plugIn: false }, 2030), ['petrol']);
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
