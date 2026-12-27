import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { dummyCar, dummyHouse, dummyTariff, dummyYear, startApp } from './helpers/dummy.js';

const send = (url, method, body, headers = { 'Content-Type': 'application/json' }) =>
  fetch(url, { method, headers, body: JSON.stringify(body) });

test('an empty data folder gives the defaults', async (t) => {
  const { url } = await startApp(t);
  const state = await (await fetch(`${url}/api/state`)).json();
  assert.deepEqual(state.years, []);
  assert.deepEqual(state.config.members, []);
  assert.equal(state.config.preferences.language, 'pt-PT');
});

test('years are listed in order and can be read', async (t) => {
  const { url } = await startApp(t, { years: [dummyYear(2031), dummyYear(2030)] });
  assert.deepEqual((await (await fetch(`${url}/api/state`)).json()).years, [2030, 2031]);
  assert.deepEqual(await (await fetch(`${url}/api/years/2030`)).json(), dummyYear(2030));
  assert.equal((await fetch(`${url}/api/years/1999`)).status, 404);
});

test('members can be added, renamed and removed', async (t) => {
  const { url, store } = await startApp(t);
  const added = await send(`${url}/api/members`, 'POST', { name: '  Ana ' });
  assert.equal(added.status, 201);
  const { id, name } = await added.json();
  assert.equal(name, 'Ana');

  assert.equal((await send(`${url}/api/members/${id}`, 'PUT', { name: 'Eva' })).status, 200);
  await send(`${url}/api/owners`, 'PUT', { line: 'revenues:vencimento-ana', memberId: id });
  assert.deepEqual((await store.getConfig()).owners, { 'revenues:vencimento-ana': id });

  assert.equal((await fetch(`${url}/api/members/${id}`, { method: 'DELETE' })).status, 200);
  const config = await store.getConfig();
  assert.deepEqual(config.members, []);
  assert.deepEqual(config.owners, {});
});

test('invalid changes are refused and nothing is saved', async (t) => {
  const { url, store } = await startApp(t, { members: ['Ana'] });
  const before = await store.getConfig();
  const cases = [
    ['members', 'POST', { name: ' ' }, 400, 'invalidName'],
    ['members', 'POST', { name: 'x'.repeat(41) }, 400, 'invalidName'],
    ['members', 'POST', { name: 'ANA' }, 409, 'duplicateName'],
    ['members/unknown', 'PUT', { name: 'Eva' }, 404, 'memberNotFound'],
    ['owners', 'PUT', { line: 'revenues:x', memberId: 'unknown' }, 404, 'memberNotFound'],
    ['owners', 'PUT', { line: '__proto__', memberId: null }, 400, 'invalidLine'],
    ['preferences', 'PUT', { theme: 'pink' }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { other: 1 }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { cards: { car: 'alerts' } }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { cards: { car: ['alerts', 'alerts'] } }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { cards: { '__proto__x': [] } }, 400, 'invalidPreferences'],
  ];
  for (const [route, method, body, status, error] of cases) {
    const response = await send(`${url}/api/${route}`, method, body);
    assert.equal(response.status, status, `${route} ${JSON.stringify(body)}`);
    assert.equal((await response.json()).error, error);
  }
  assert.deepEqual(await store.getConfig(), before);
});

test('parallel changes are all kept, without leftover files', async (t) => {
  const { url, store, dataDir } = await startApp(t);
  await Promise.all(Array.from({ length: 10 }, (_, index) => send(`${url}/api/members`, 'POST', { name: `P${index}` })));
  assert.equal((await store.getConfig()).members.length, 10);
  assert.deepEqual(await readdir(dataDir, { recursive: true }), ['household', path.join('household', 'members.json')]);
});

test('a damaged config file is never overwritten', async (t) => {
  const { url, dataDir } = await startApp(t, { members: ['Ana'] });
  t.mock.method(console, 'error', () => {});
  const file = path.join(dataDir, 'household', 'members.json');
  await writeFile(file, '{ damaged');
  assert.equal((await send(`${url}/api/members`, 'POST', { name: 'Eva' })).status, 500);
  assert.equal(await readFile(file, 'utf8'), '{ damaged');
});

test('requests from other sites and files outside public are refused', async (t) => {
  const { url } = await startApp(t);
  const raw = (target, headers) => new Promise((resolve, reject) => {
    const { port } = new URL(url);
    http.get({ host: '127.0.0.1', port, path: target, headers }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(await raw('/api/state', { Host: 'evil.example' }), 403);
  assert.equal(await raw('/api/state', { Origin: 'https://evil.example' }), 403);
  assert.equal(await raw('/..%2fpackage.json', {}), 404);
  assert.equal(await raw('/..%2fserver%2fapp.js', {}), 404);
  assert.equal(await raw('/%', {}), 400);
  assert.equal(await raw('/', {}), 200);
  assert.equal((await send(`${url}/api/members`, 'POST', { name: 'Eva' }, { 'Content-Type': 'text/plain' })).status, 415);
});

test('what belongs to a year is in its folder, with one file per kind of data', async (t) => {
  const { url, store, dataDir } = await startApp(t);
  const { id: houseId } = await dummyHouse(store);
  const added = await send(`${url}/api/expenses/2030/food`, 'POST', { month: 0, amount: 12.345, date: '2029-12-30', description: ' Loja ' });
  assert.equal(added.status, 201);
  const { id, ...entry } = await added.json();
  assert.deepEqual(entry, { month: 0, amount: 12.35, date: '2029-12-30', description: 'Loja', houseId: null, items: [] });
  await send(`${url}/api/expenses/2030/bills/water/${houseId}/12`, 'PUT', { amount: 40 });
  await send(`${url}/api/readings/water`, 'POST', { houseId, date: '2030-11-20', billMonth: '2031-01', values: { water: 7 } });
  assert.deepEqual((await readdir(path.join(dataDir, 'years', '2030'))).sort(), ['bills-water.json', 'food.json']);
  assert.deepEqual(await readdir(path.join(dataDir, 'years', '2031')), ['readings-water.json']);

  const data = await (await fetch(`${url}/api/expenses/2030`)).json();
  assert.deepEqual(data.bills[`water-${houseId}`].months[11], { amount: 40, paid: false });
  assert.equal(data.readings[`water-${houseId}`].length, 1);
  assert.deepEqual((await (await fetch(`${url}/api/state`)).json()).expenseYears, [2030]);

  assert.equal((await send(`${url}/api/expenses/2030/food/${id}`, 'PUT', { month: 1, amount: 5 })).status, 200);
  assert.equal((await fetch(`${url}/api/expenses/2030/food/${id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual((await (await fetch(`${url}/api/expenses/2030`)).json()).food.entries, []);
});

test('a bill starts as not paid and needs an amount to be paid', async (t) => {
  const { url, store } = await startApp(t);
  const { id } = await dummyHouse(store);
  const bill = async (body) => (await send(`${url}/api/expenses/2030/bills/energy/${id}/1`, 'PUT', body)).json();
  assert.deepEqual(await bill({ paid: true }), { error: 'amountMissing' });
  assert.deepEqual(await bill({ amount: 80 }), { amount: 80, paid: false });
  assert.deepEqual(await bill({ paid: true }), { amount: 80, paid: true });
  assert.deepEqual(await bill({ amount: 81 }), { amount: 81, paid: true });
  assert.deepEqual(await bill({ amount: null }), { amount: null, paid: false });
});

test('invalid expenses and readings are refused', async (t) => {
  const { url, store } = await startApp(t);
  const { id: houseId } = await dummyHouse(store);
  const reading = { houseId, date: '2030-01-20', billMonth: '2030-03', values: { water: 5 } };
  const { id } = await store.addReading('water', reading);
  const cases = [
    ['expenses/2030/food', 'POST', { month: 12, amount: 1 }, 400, 'invalidMonth'],
    ['expenses/2030/food', 'POST', { month: 1, amount: '1' }, 400, 'invalidAmount'],
    ['expenses/2030/food', 'POST', { month: 1, amount: 1, date: '2030-02-31' }, 400, 'invalidDate'],
    ['expenses/2030/food', 'POST', { month: 1, amount: 1, description: 'x'.repeat(81) }, 400, 'invalidDescription'],
    ['expenses/2030/food/unknown', 'PUT', { month: 1, amount: 1 }, 404, 'entryNotFound'],
    ['expenses/1000/food', 'POST', { month: 1, amount: 1 }, 404, 'yearNotFound'],
    [`expenses/2030/bills/other/${houseId}/1`, 'PUT', { amount: 1 }, 404, 'notFound'],
    [`expenses/2030/bills/water/${houseId}/13`, 'PUT', { amount: 1 }, 404, 'notFound'],
    ['expenses/2030/bills/water/other/1', 'PUT', { amount: 1 }, 404, 'houseNotFound'],
    ['expenses/2030/food', 'POST', { month: 1, amount: 1, houseId: 'other' }, 404, 'houseNotFound'],
    ['readings/water', 'POST', { ...reading, houseId: 'other' }, 404, 'houseNotFound'],
    ['readings/water', 'POST', reading, 409, 'duplicateReading'],
    ['readings/water', 'POST', { ...reading, billMonth: '2030-13' }, 400, 'invalidMonth'],
    ['readings/water', 'POST', { ...reading, billMonth: '2030-04', values: {} }, 400, 'invalidReading'],
    ['readings/constructor', 'POST', reading, 404, 'notFound'],
  ];
  for (const [route, method, body, status, error] of cases) {
    const response = await send(`${url}/api/${route}`, method, body);
    assert.deepEqual([response.status, (await response.json()).error], [status, error], `${route} ${JSON.stringify(body)}`);
  }
  assert.equal((await send(`${url}/api/readings/water/${id}`, 'PUT', { ...reading, values: { water: 6 } })).status, 200);
  assert.equal((await fetch(`${url}/api/readings/water/${id}`, { method: 'DELETE' })).status, 200);
});

test('tariffs are saved in one file per supply, and invalid ones are refused', async (t) => {
  const { url, dataDir } = await startApp(t);
  const tariff = dummyTariff('gas', '2030-01-01');
  const added = await send(`${url}/api/tariffs/gas`, 'POST', tariff);
  assert.equal(added.status, 201);
  const { id } = await added.json();
  assert.deepEqual(await readdir(path.join(dataDir, 'tariffs')), ['gas.json']);
  const changed = { from: '2030-02-01', values: { ...tariff.values, energy: 0.123456 } };
  assert.equal((await send(`${url}/api/tariffs/gas/${id}`, 'PUT', changed)).status, 200);
  const tariffs = await (await fetch(`${url}/api/tariffs`)).json();
  assert.deepEqual(tariffs, { water: [], electricity: [], gas: [{ id, houseId: null, ...changed }] });

  const cases = [
    ['gas', changed, 409, 'duplicateTariff'],
    ['gas', { ...tariff, from: '' }, 400, 'invalidDate'],
    ['gas', { ...tariff, values: { ...tariff.values, energy: null } }, 400, 'invalidTariff'],
    ['gas', { ...tariff, values: { ...tariff.values, discount: 101 } }, 400, 'invalidTariff'],
    ['gas', { ...tariff, values: { ...tariff.values, energy: -1 } }, 400, 'invalidTariff'],
    ['constructor', tariff, 404, 'notFound'],
  ];
  for (const [supply, body, status, error] of cases) {
    const response = await send(`${url}/api/tariffs/${supply}`, 'POST', body);
    assert.deepEqual([response.status, (await response.json()).error], [status, error]);
  }
  const water = dummyTariff('water', '2030-01-01');
  water.values.waterTier3 = null;
  assert.equal((await send(`${url}/api/tariffs/water`, 'POST', water)).status, 201);
  assert.equal((await fetch(`${url}/api/tariffs/gas/${id}`, { method: 'DELETE' })).status, 200);
});

test('the lines of a receipt are saved with the purchase, and stay when it is edited', async (t) => {
  const { url } = await startApp(t);
  const { id } = await (await send(`${url}/api/expenses/2030/food`, 'POST', { month: 0, amount: 5 })).json();
  assert.deepEqual(await (await fetch(`${url}/api/receipts`)).json(), []);
  const items = [{ name: ' Arroz ', quantity: 2, unit: 'un', price: 3, amount: 6 }, { name: 'Desconto', amount: -1 }];
  const route = `${url}/api/expenses/2030/food/${id}/items`;
  assert.equal((await send(route, 'PUT', { items })).status, 200);
  await send(`${url}/api/expenses/2030/food/${id}`, 'PUT', { month: 1, amount: 5 });
  const [receipt] = await (await fetch(`${url}/api/receipts`)).json();
  assert.deepEqual([receipt.year, receipt.month], [2030, 1]);
  assert.deepEqual(receipt.items, [
    { name: 'Arroz', quantity: 2, unit: 'un', price: 3, amount: 6 }, { name: 'Desconto', quantity: null, unit: 'un', price: null, amount: -1 },
  ]);
  for (const [body, error] of [
    [{}, 'invalidItems'], [{ items: [{ amount: 1 }] }, 'invalidItems'], [{ items: [{ name: 'x' }] }, 'invalidAmount'],
    [{ items: [{ name: 'x', amount: 1, unit: 'm' }] }, 'invalidItems'], [{ items: [{ name: 'x', amount: 1, quantity: 0 }] }, 'invalidItems'],
  ]) {
    const response = await send(route, 'PUT', body);
    assert.deepEqual([response.status, (await response.json()).error], [400, error]);
  }
  assert.equal((await send(`${url}/api/expenses/2030/food/other/items`, 'PUT', { items })).status, 404);
});

test('closing a year opens the next one with the same lines and values', async (t) => {
  const { url, store } = await startApp(t, { years: [dummyYear(2029), dummyYear(2030)], today: '2031-01-01' });
  const close = (year) => send(`${url}/api/years/${year}/close`, 'POST', {});
  assert.deepEqual((await (await fetch(`${url}/api/state`)).json()).config.closedYears, []);
  for (const [year, status, error] of [[2031, 409, 'yearNotOver'], [2028, 404, 'yearNotFound']]) {
    const response = await close(year);
    assert.deepEqual([response.status, (await response.json()).error], [status, error]);
  }
  assert.equal((await close(2030)).status, 200);
  assert.deepEqual(await store.getYear(2031), dummyYear(2031));

  // A year that already exists is never replaced, and closing twice changes nothing.
  await store.saveYear(dummyYear(2031, 5));
  assert.equal((await close(2030)).status, 200);
  assert.deepEqual(await store.getYear(2031), dummyYear(2031, 5));
  assert.deepEqual((await store.getConfig()).closedYears, [2030]);
  assert.equal((await send(`${url}/api/expenses/2030/bills/water/${(await dummyHouse(store)).id}/12`, 'PUT', { amount: 5 })).status, 200);
});

test('a year with expenses only can be closed too', async (t) => {
  const { url, store } = await startApp(t, { today: '2031-01-01' });
  await store.addFood(2030, { month: 0, amount: 1 });
  assert.equal((await send(`${url}/api/years/2030/close`, 'POST', {})).status, 200);
  assert.deepEqual(await store.listYears(), []);
});

test('refuels and maintenance are checked, saved and removed', async (t) => {
  const { url, store, dataDir } = await startApp(t);
  const call = async (method, path, body) => {
    const response = await send(`${url}/api/car/${path}`, method, body);
    return [response.status, await response.json()];
  };
  const refuse = async (method, path, body, status, error) => assert.deepEqual(await call(method, path, body), [status, { error }]);
  const car = await dummyCar(store);

  const refuel = { carId: car.id, fuel: 'lpg', date: '2030-12-27', month: '2031-01', km: 1000, price: 0.924, amount: 34.84 };
  const [status, saved] = await call('POST', 'refuels', refuel);
  assert.deepEqual([status, saved], [201, { id: saved.id, ...refuel }]);
  for (const [change, code, error] of [[{ carId: 'x' }, 404, 'carNotFound'], [{ fuel: 'diesel' }, 400, 'invalidFuel'], [{ price: -1 }, 400, 'invalidPrice'],
    [{ km: 1.5 }, 400, 'invalidKm'], [{ km: null }, 400, 'invalidKm'], [{ month: '2031-13' }, 400, 'invalidMonth'], [{ date: '' }, 400, 'invalidDate'], [{ amount: null }, 400, 'invalidAmount']]) {
    await refuse('POST', 'refuels', { ...refuel, ...change }, code, error);
  }

  const cost = { carId: car.id, type: 'service', date: '2030-03-02', month: '2030-03', km: 900, amount: 100, title: 'Óleo', notes: 'x', parts: ['oil'] };
  const [, service] = await call('POST', 'maintenance', cost);
  assert.equal((await call('POST', 'maintenance', { ...cost, type: 'iuc', km: null, parts: [] }))[0], 201);
  await refuse('POST', 'maintenance', { ...cost, km: null }, 400, 'partsNeedKm');
  await refuse('POST', 'maintenance', { ...cost, type: 'constructor' }, 400, 'invalidCostType');
  assert.equal((await call('PUT', `maintenance/${service.id}`, { ...cost, amount: 120 }))[1].amount, 120);

  assert.deepEqual((await (await fetch(`${url}/api/state`)).json()).expenseYears, [2030, 2031]);
  await assert.rejects(store.updateHouseholdItem('cars', car.id, { ...car, fuels: ['petrol'] }), /fuelInUse/);
  await assert.rejects(store.removeHouseholdItem('cars', car.id), /carInUse/);
  // An entry that changes to another year moves to the folder of that year.
  assert.equal((await call('PUT', `refuels/${saved.id}`, { ...refuel, month: '2030-12' }))[1].month, '2030-12');
  assert.deepEqual((await store.getCar()).refuels.map((entry) => [entry.id, entry.month]), [[saved.id, '2030-12']]);
  await refuse('POST', 'other', {}, 404, 'notFound');
  await refuse('DELETE', 'refuels/other', undefined, 404, 'entryNotFound');
  assert.equal((await call('DELETE', `refuels/${saved.id}`))[0], 200);
  assert.deepEqual((await readdir(path.join(dataDir, 'years', '2030'))).sort(), ['car-maintenance.json', 'car-refuels.json']);
});
