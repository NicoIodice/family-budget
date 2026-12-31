import assert from 'node:assert/strict';
import { test } from 'node:test';
import { carProblem, costTotals, currentKm, electrificationsOf, fuelSummary, fuelsInYear, fuelsOf, isRead, maintenanceNotifications, parsePlate, parsePrice, parseRegistrationNumber, partAlerts, partsOf, powertrain, savedPlate, searchMaintenance, totalsByMonth, withDistances } from '../public/js/car.js';

const refuel = (fuel, date, km, more) => ({ carId: 'a', fuel, date, month: date.slice(0, 7), km, price: 1, amount: 10, ...more });

test('maintenance is found in every year, the newest first', () => {
  const entries = [['2028-04-01', 'Quatro pneus'], ['2030-02-01', 'Óleo'], ['2029-09-01', 'Pneu furado']].map(([date, title]) => ({ date, title }));
  const find = (text) => searchMaintenance(entries, text, ({ title }) => title).map(({ date }) => date.slice(0, 4));
  assert.deepEqual(['pneus', 'PNEU', 'pneu furado', 'oleo', 'travões', '  '].map(find), [['2029', '2028'], ['2029', '2028'], ['2029'], ['2030'], [], []]);
});

test('the numbers of a registration certificate are read as they are printed', () => {
  const read = (name, ...texts) => texts.map((text) => parseRegistrationNumber(name, text));
  assert.deepEqual(read('engineSize', '1234', '1 234', '1.234', '0', '', ' - ', '–'), [1234, 1234, 1234, 0, null, null, null]);
  assert.deepEqual(read('power', '60.0', '60,0', '60', '61,25'), [60, 60, 60, 61.25]);
  for (const [name, text] of [['engineSize', '1234,5'], ['engineSize', '-5'], ['power', '1.234'], ['co2', '150 g'], ['voltage', 'x']]) {
    assert.ok(Number.isNaN(parseRegistrationNumber(name, text)), text);
  }
});

test('the electrification and the fuels say what moves a vehicle, and what can be put in it', () => {
  const kind = (...fuels) => powertrain({ fuels, electrification: 'none' });
  assert.deepEqual([kind(), kind('petrol'), kind('lpg', 'petrol'), powertrain({ fuels: ['petrol'], electrification: 'mhev' })], [null, 'petrol', 'bifuel', 'mhev']);
  // Only a vehicle with a plug can be charged.
  const fuels = (electrification, vehicle = 'car') => fuelsOf({ kind: vehicle, electrification }, ['petrol', 'electric']).join();
  assert.deepEqual(['none', 'mhev', 'hev', 'phev', 'erev', 'bev'].map((item) => fuels(item)),
    ['petrol', 'petrol', 'petrol', 'petrol,electric', 'petrol,electric', 'electric']);
  assert.deepEqual([fuels('none', 'bicycle'), fuels('bev', 'bicycle'), electrificationsOf('scooter')], ['', 'electric', ['none', 'bev']]);
  assert.deepEqual([partsOf({ kind: 'boat', fuels: ['diesel'] }), partsOf({ kind: 'bicycle', fuels: ['electric'], electrification: 'bev' })], [[], []]);
  assert.ok(partsOf({ kind: 'motorcycle', fuels: ['petrol'], electrification: 'none' }).includes('oil'));
  const electric = { kind: 'car', fuels: ['electric'], electrification: 'bev' };
  assert.ok(!partsOf(electric).includes('oil') && partsOf(electric).includes('brakes'));
});

test('what makes no sense in a car is refused', () => {
  const problem = (change) => carProblem({ kind: 'car', electrification: 'none', year: 2010, fuels: ['petrol'], lpgSince: null, plate: '', ...change }, 2030);
  assert.equal(problem({}), null);
  assert.equal(problem({ year: 2031 }), null);
  for (const [change, code] of [[{ year: 2032 }, 'invalidCarYear'], [{ year: 1900 }, 'invalidCarYear'], [{ fuels: ['petrol', 'diesel'] }, 'petrolAndDiesel'],
    [{ fuels: ['lpg'] }, 'gasNeedsFuel'], [{ fuels: ['electric'], electrification: 'bev', year: 1980 }, 'electricTooOld'], [{ fuels: [], electrification: 'mhev' }, 'hybridNeedsFuel'], [{ lpgSince: 2009 }, 'invalidLpgYear'],
    [{ plate: 'ABC' }, 'invalidPlate'], [{ plate: 'AA-00-00' }, 'plateTooOld']]) assert.equal(problem(change), code);
  assert.equal(problem({ kind: 'boat', plate: 'X123' }), null); // only what goes on the road has a plate of these
  assert.deepEqual([savedPlate('boat', 'X 123'), savedPlate('car', 'x'), savedPlate('van', '00aa00')], ['X 123', 'invalid', '00-AA-00']);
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
  assert.deepEqual([alerts.oil, alerts.brakes, alerts.shocks, alerts.airFilter], [[14_000, 'warning'], [8900, 'bad'], [24_000, 'warning'], [null, null]]);
  data.refuels[0].km = 115_000;
  assert.equal(partAlerts(car, data).find(({ part }) => part === 'oil').status, 'bad');
  assert.ok(!partsOf(car).includes('lpgFilter'));
});

test('a part gives a notification when it gets near its limit, and another when it is urgent', () => {
  const car = { id: 'a', name: 'A', kind: 'car', fuels: ['petrol'], limits: { oil: 10_000 } };
  const change = (id, date, km) => ({ id, carId: 'a', date, km, parts: ['oil'] });
  const data = { cars: [car], refuels: [], maintenance: [change('m1', '2030-01-01', 1000)] };
  const found = () => maintenanceNotifications(data).map(({ part, level, date, used, changedOn, isOver }) => [part, level, date, used, changedOn, isOver]);
  const drive = (date, km) => data.refuels.push(refuel('petrol', date, km));
  drive('2030-02-01', 9900);
  assert.deepEqual(found(), []);
  drive('2030-03-01', 10_000); // 90%
  assert.deepEqual(found(), [['oil', 'warning', '2030-03-01', 9000, null, false]]);
  drive('2030-04-01', 10_500); // 95%
  drive('2030-05-01', 11_600);
  assert.deepEqual(found(), [['oil', 'bad', '2030-04-01', 10_600, null, false], ['oil', 'warning', '2030-03-01', 9000, null, true]]);
  // The change ends them, and the next ones count from it. When the same km get to both there is only the red one.
  data.maintenance.push(change('m2', '2030-06-01', 12_000));
  assert.ok(maintenanceNotifications(data).every(({ isOver, changedOn }) => isOver && changedOn === '2030-06-01'));
  drive('2030-07-01', 23_000);
  assert.deepEqual(found()[0], ['oil', 'bad', '2030-07-01', 11_000, null, false]);
  assert.equal(found().length, 3);
  const [latest, before] = maintenanceNotifications(data);
  assert.deepEqual([isRead(latest, {}), isRead(before, {}), isRead(latest, { [latest.id]: true }), isRead(before, { [before.id]: false })], [false, true, true, false]);
  car.endedOn = '2030-08-01'; // nothing to do about one that left the family
  assert.deepEqual(found(), []);
});
