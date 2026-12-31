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

test('years go to the archive without moving anything, and their receipts are only read when asked for', async (t) => {
  const { url, store } = await startApp(t, { members: ['Ana'], today: '2030-09-15' });
  const receipt = (year) => store.addFood(year, { month: 0, amount: 1, description: '', items: [{ name: 'Arroz', amount: 1 }] });
  for (const year of [2028, 2029, 2030]) await receipt(year);
  const years = async (query = '') => (await (await fetch(`${url}/api/receipts${query}`)).json()).map(({ year }) => year);
  const archived = await send(`${url}/api/archive`, 'PUT', { years: [2029, 2028] });
  assert.deepEqual(await archived.json(), { archivedYears: [2028, 2029] });
  assert.deepEqual([await years(), await years('?archive')], [[2030], [2028, 2029, 2030]]);
  assert.equal((await store.getExpenses(2028)).food.entries.length, 1);
  assert.deepEqual((await (await fetch(`${url}/api/state`)).json()).folders, [2028, 2029, 2030]);
  for (const list of [[2030], [2027], ['2028'], 'all', null]) assert.equal((await send(`${url}/api/archive`, 'PUT', { years: list })).status, 409);
  await send(`${url}/api/undo/${archived.headers.get('X-Undo')}`, 'POST', {});
  assert.deepEqual(await years(), [2028, 2029, 2030]);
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
    ['preferences', 'PUT', { messageTime: 7 }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { other: 1 }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { noCar: 'yes' }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { tariffsChecked: '2030' }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { notifications: { 'a b': true } }, 400, 'invalidPreferences'],
    ['preferences', 'PUT', { notifications: { a: 'yes' } }, 400, 'invalidPreferences'],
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
  const [ana] = await store.getMembers();
  assert.deepEqual(entry, { month: 0, amount: 12.35, date: '2029-12-30', description: 'Loja', houseId: null, payerId: ana.id, items: [] });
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
  const { url, dataDir, store } = await startApp(t);
  const tariff = dummyTariff('gas', '2030-01-01');
  const early = await send(`${url}/api/tariffs/gas`, 'POST', tariff);
  assert.deepEqual([early.status, (await early.json()).error], [409, 'needHouse']);
  const { id: houseId } = await dummyHouse(store);
  tariff.houseId = houseId;
  const added = await send(`${url}/api/tariffs/gas`, 'POST', tariff);
  assert.equal(added.status, 201);
  const { id } = await added.json();
  assert.deepEqual(await readdir(path.join(dataDir, 'tariffs')), ['gas.json']);
  const changed = { houseId, from: '2030-02-01', provider: 'Gás de Teste', values: { ...tariff.values, energy: 0.123456 } };
  assert.equal((await send(`${url}/api/tariffs/gas/${id}`, 'PUT', changed)).status, 200);
  const tariffs = await (await fetch(`${url}/api/tariffs`)).json();
  assert.deepEqual(tariffs, { water: [], electricity: [], gas: [{ id, ...changed }] });

  const { providers } = await store.getCatalog();
  assert.deepEqual(providers.find(({ name }) => name === 'Gás de Teste')?.kinds, ['gas']); // offered the next time

  const cases = [
    ['gas', changed, 409, 'duplicateTariff'],
    ['gas', { ...tariff, provider: ' ' }, 400, 'invalidProvider'],
    ['gas', { ...tariff, from: '' }, 400, 'invalidDate'],
    ['gas', { ...tariff, values: { ...tariff.values, energy: null } }, 400, 'invalidTariff'],
    ['gas', { ...tariff, values: { ...tariff.values, discount: 101 } }, 400, 'invalidTariff'],
    ['gas', { ...tariff, values: { ...tariff.values, energy: -1 } }, 400, 'invalidTariff'],
    ['gas', { ...tariff, houseId: 'other' }, 404, 'houseNotFound'],
    ['constructor', tariff, 404, 'notFound'],
  ];
  for (const [supply, body, status, error] of cases) {
    const response = await send(`${url}/api/tariffs/${supply}`, 'POST', body);
    assert.deepEqual([response.status, (await response.json()).error], [status, error]);
  }
  const water = { houseId, ...dummyTariff('water', '2030-01-01') };
  water.values.waterTier3 = null;
  assert.equal((await send(`${url}/api/tariffs/water`, 'POST', water)).status, 201);
  assert.equal((await fetch(`${url}/api/tariffs/gas/${id}`, { method: 'DELETE' })).status, 200);
});

test('the lines of a receipt are saved with the purchase, and stay when it is edited', async (t) => {
  const { url } = await startApp(t);
  const { id } = await (await send(`${url}/api/expenses/2030/food`, 'POST', { month: 0, amount: 5 })).json();
  assert.deepEqual(await (await fetch(`${url}/api/receipts`)).json(), []);
  const items = [{ name: ' Arroz ', quantity: 2, unit: 'un', price: 3, vat: 6, amount: 6 }, { name: 'Desconto', amount: -1 }];
  const route = `${url}/api/expenses/2030/food/${id}/items`;
  assert.equal((await send(route, 'PUT', { items })).status, 200);
  await send(`${url}/api/expenses/2030/food/${id}`, 'PUT', { month: 1, amount: 5 });
  const [receipt] = await (await fetch(`${url}/api/receipts`)).json();
  assert.deepEqual([receipt.year, receipt.month], [2030, 1]);
  assert.deepEqual(receipt.items, [
    { name: 'Arroz', quantity: 2, unit: 'un', price: 3, vat: 6, amount: 6 }, { name: 'Desconto', quantity: null, unit: 'un', price: null, vat: null, amount: -1 },
  ]);
  for (const [body, error] of [
    [{}, 'invalidItems'], [{ items: [{ amount: 1 }] }, 'invalidItems'], [{ items: [{ name: 'x' }] }, 'invalidAmount'],
    [{ items: [{ name: 'x', amount: 1, unit: 'm' }] }, 'invalidItems'], [{ items: [{ name: 'x', amount: 1, quantity: 0 }] }, 'invalidItems'], [{ items: [{ name: 'x', amount: 1, vat: 101 }] }, 'invalidItems'],
  ]) {
    const response = await send(route, 'PUT', body);
    assert.deepEqual([response.status, (await response.json()).error], [400, error]);
  }
  assert.equal((await send(`${url}/api/expenses/2030/food/other/items`, 'PUT', { items })).status, 404);
  // A new purchase can come with its list, and nothing is saved when the list is wrong.
  const added = await (await send(`${url}/api/expenses/2031/food`, 'POST', { month: 0, amount: 5, items })).json();
  assert.deepEqual(added.items.map(({ name, vat }) => [name, vat]), [['Arroz', 6], ['Desconto', null]]);
  assert.equal((await send(`${url}/api/expenses/2031/food`, 'POST', { month: 0, amount: 5, items: [{ amount: 1 }] })).status, 400);
  assert.equal((await (await fetch(`${url}/api/expenses/2031`)).json()).food.entries.length, 1);
});

test('closing a year opens the next one with the same lines and values', async (t) => {
  const { url, store } = await startApp(t, { years: [dummyYear(2029), dummyYear(2030)], today: '2031-01-01' });
  const close = (year) => send(`${url}/api/years/${year}/close`, 'POST', {});
  assert.deepEqual((await (await fetch(`${url}/api/state`)).json()).config.closedYears, []);
  const plan = (year) => send(`${url}/api/years/${year}/plan`, 'POST', {});
  for (const [action, year, status, error] of [[close, 2031, 409, 'yearNotOver'], [close, 2028, 404, 'yearNotFound'], [close, 2030, 409, 'planNotStarted'], [plan, 2030, 409, 'planNotNow'], [plan, 2032, 409, 'planNotNow']]) {
    const response = await action(year);
    assert.deepEqual([response.status, (await response.json()).error], [status, error]);
  }
  // The plan starts the year, and what was confirmed is not lost when it is started twice.
  assert.equal((await plan(2031)).status, 200);
  assert.deepEqual(await store.getYear(2031), dummyYear(2031));
  assert.equal((await send(`${url}/api/preferences`, 'PUT', { planReviewed: ['tariffs'], planSeen: '2030-draft-late' })).status, 200);
  assert.deepEqual(await (await plan(2031)).json(), { year: 2031, reviewed: ['tariffs'], seen: '2030-draft-late' });
  for (const wrong of [{ planReviewed: ['other'] }, { planSeen: 5 }, { planYear: 2040 }]) assert.equal((await send(`${url}/api/preferences`, 'PUT', wrong)).status, 400);
  assert.equal((await close(2030)).status, 200);
  assert.deepEqual(await store.getYear(2031), dummyYear(2031));

  // A year that already exists is never replaced, and closing twice changes nothing.
  await store.saveYear(dummyYear(2031, 5));
  assert.equal((await close(2030)).status, 200);
  assert.deepEqual(await store.getYear(2031), dummyYear(2031, 5));
  const { closedYears, preferences } = await store.getConfig();
  assert.deepEqual([closedYears, preferences.tariffsChecked], [[2030], 2031]); // the tariffs were confirmed in the plan
});

test('a family without expenses can plan the next year in December, and close it from the 25th', async (t) => {
  const { url, store } = await startApp(t, { today: '2030-12-25', members: ['Ana'] });
  assert.equal((await send(`${url}/api/years/2030/close`, 'POST', {})).status, 409);
  assert.equal((await send(`${url}/api/years/2031/plan`, 'POST', {})).status, 200);
  assert.equal((await send(`${url}/api/years/2030/close`, 'POST', {})).status, 200);
  assert.deepEqual((await store.getConfig()).closedYears, [2030]);
  // Opened again, the plan is a draft as before.
  assert.equal((await send(`${url}/api/years/2030/reopen`, 'POST', {})).status, 200);
  const { closedYears, plan } = await store.getConfig();
  assert.deepEqual([closedYears, plan.year], [[], 2031]);
});

test('a closed year keeps its values and cannot be changed until it is opened again', async (t) => {
  const { url, store, dataDir } = await startApp(t, { years: [dummyYear(2030)], today: '2031-02-01' });
  const { id: houseId } = await dummyHouse(store);
  const car = await dummyCar(store);
  const food = await store.addFood(2030, { month: 0, amount: 1 });
  const refuel = { carId: car.id, fuel: 'lpg', price: 1, amount: 10 };
  await store.addCarEntry('refuels', { ...refuel, date: '2029-12-01', month: '2029-12', km: 1000 });
  const { id: refuelId } = await store.addCarEntry('refuels', { ...refuel, date: '2030-01-10', month: '2030-01', km: 1400 });
  const tariff = await store.addTariff('water', { houseId, ...dummyTariff('water', '2029-01-01') });
  const reading = { houseId, values: { water: 100 } };
  await store.addReading('water', { ...reading, date: '2029-11-20', billMonth: '2030-01' });
  const { id: readingId } = await store.addReading('water', { ...reading, date: '2029-12-20', billMonth: '2030-02', values: { water: 110 } });

  await send(`${url}/api/years/2031/plan`, 'POST', {});
  assert.equal((await send(`${url}/api/years/2030/close`, 'POST', {})).status, 200);
  const closing = await (await fetch(`${url}/api/years/2030/closing`)).json();
  const { total } = closing.readings[`water-${houseId}`][1].estimate;
  assert.ok(total > 0);
  assert.deepEqual([closing.refuels.length, closing.refuels[0].distance, closing.houses[0].name, closing.cars[0].id], [1, 400, 'Casa A', car.id]);

  // What changes later does not change the closed year.
  await store.updateTariff('water', tariff.id, dummyTariff('water', '2029-01-01', 2));
  assert.equal((await store.getClosing(2030)).readings[`water-${houseId}`][1].estimate.total, total);
  const before = await readFile(path.join(dataDir, 'years/2030/food.json'), 'utf8');
  for (const [method, address, body] of [
    ['POST', 'expenses/2030/food', { month: 0, amount: 1 }], ['PUT', `expenses/2030/food/${food.id}`, { month: 0, amount: 2 }],
    ['DELETE', `expenses/2030/food/${food.id}`], ['PUT', `expenses/2030/food/${food.id}/items`, { items: [] }],
    ['PUT', `expenses/2030/bills/water/${houseId}/12`, { amount: 5 }],
    ['DELETE', `readings/water/${readingId}`], ['POST', 'readings/water', { ...reading, date: '2030-02-20', billMonth: '2030-04' }],
    ['POST', 'car/refuels', { ...refuel, date: '2030-12-20', month: '2030-12', km: 2000 }],
    ['PUT', `car/refuels/${refuelId}`, { ...refuel, date: '2030-01-10', month: '2031-01', km: 1400 }], ['DELETE', `car/refuels/${refuelId}`],
  ]) {
    const response = await send(`${url}/api/${address}`, method, body);
    assert.deepEqual([address, response.status, (await response.json()).error], [address, 409, 'yearClosed']);
  }
  await assert.rejects(store.saveYear(dummyYear(2030)), /yearClosed/);
  assert.equal(await readFile(path.join(dataDir, 'years/2030/food.json'), 'utf8'), before);

  assert.equal((await send(`${url}/api/years/2030/reopen`, 'POST', {})).status, 200);
  assert.deepEqual([(await store.getConfig()).closedYears, await store.getClosing(2030)], [[], null]);
  assert.equal((await send(`${url}/api/expenses/2030/food/${food.id}`, 'PUT', { month: 0, amount: 2 })).status, 200);
  assert.equal((await send(`${url}/api/years/2030/reopen`, 'POST', {})).status, 404);
});

test('the last change can be undone, whatever it was', async (t) => {
  const { url, store } = await startApp(t, { years: [dummyYear(2030)], today: '2031-02-01' });
  const change = async (method, address, body) => {
    const response = await send(`${url}/api/${address}`, method, body);
    assert.ok(response.ok, address);
    return { undo: response.headers.get('X-Undo'), result: await response.json() };
  };
  const undo = async (id) => { const response = await send(`${url}/api/undo/${id}`, 'POST', {}); return [response.status, (await response.json()).error]; };
  const foods = async () => (await store.getExpenses(2030)).food.entries.map((entry) => entry.amount);

  const added = await change('POST', 'expenses/2030/food', { month: 0, amount: 5 });
  const edited = await change('PUT', `expenses/2030/food/${added.result.id}`, { month: 0, amount: 6 });
  assert.deepEqual(await undo(added.undo), [409, 'cannotUndo']); // only the last one
  assert.deepEqual(await undo(edited.undo), [200, undefined]);
  assert.deepEqual(await foods(), [5]);
  assert.deepEqual(await undo(edited.undo), [409, 'cannotUndo']);
  const removed = await change('DELETE', `expenses/2030/food/${added.result.id}`, undefined);
  assert.deepEqual([await foods(), await undo(removed.undo), await foods()], [[], [200, undefined], [5]]);

  // An entry moved to another year is in two files, and a member removed also changes the lines.
  const car = await dummyCar(store);
  const refuel = { carId: car.id, fuel: 'lpg', date: '2030-12-28', month: '2030-12', km: 1, price: null, amount: 1 };
  const { result } = await change('POST', 'car/refuels', refuel);
  const moved = await change('PUT', `car/refuels/${result.id}`, { ...refuel, month: '2031-01' });
  assert.deepEqual(await undo(moved.undo), [200, undefined]);
  assert.deepEqual((await store.getCar()).refuels.map((entry) => entry.month), ['2030-12']);
  const rui = await store.addMember({ name: 'Rui' });
  await store.setOwner('expenses:casa', rui.id);
  const gone = await change('DELETE', `members/${rui.id}`, undefined);
  assert.deepEqual((await store.getConfig()).owners, {});
  await undo(gone.undo);
  assert.deepEqual((await store.getConfig()).owners, { 'expenses:casa': rui.id });

  // A picture is sent apart, is served as an image, and comes back when its change is undone.
  const image = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5]).toString('base64')}`;
  const { version } = (await change('PUT', `images/members/${rui.id}`, { image })).result;
  const shown = await fetch(`${url}/api/images/members/${rui.id}/${version}`);
  assert.deepEqual([shown.headers.get('Content-Type'), (await shown.arrayBuffer()).byteLength], ['image/png', 9]);
  const without = await change('DELETE', `images/members/${rui.id}`, undefined);
  assert.equal((await fetch(`${url}/api/images/members/${rui.id}/${version}`)).status, 404);
  await undo(without.undo);
  assert.equal((await (await fetch(`${url}/api/state`)).json()).pictures.members[rui.id], version);

  // The page can show a picture that was chosen and is not saved yet, and nothing else from outside the server.
  assert.match((await fetch(url)).headers.get('Content-Security-Policy'), /^default-src 'self'; img-src 'self' data:;/);

  // Something new can come with its picture, and both are undone together. A wrong picture adds nothing.
  const eva = await change('POST', 'members', { name: 'Eva', picture: image });
  const pictured = async () => (await (await fetch(`${url}/api/state`)).json()).pictures.members;
  assert.ok((await pictured())[eva.result.id]);
  assert.equal('picture' in eva.result, false);
  await undo(eva.undo);
  assert.deepEqual([Object.keys(await pictured()), (await store.getMembers()).some(({ name }) => name === 'Eva')], [[rui.id], false]);
  await assert.rejects(store.addMember({ name: 'Eva', picture: 'data:text/plain;base64,AAAA' }), /invalidPicture/);
  assert.equal((await store.getMembers()).some(({ name }) => name === 'Eva'), false);

  // Something else changed the same file in the meantime, or the year was closed.
  const late = await change('POST', 'expenses/2030/food', { month: 1, amount: 7 });
  await store.addFood(2030, { month: 1, amount: 8 });
  assert.deepEqual(await undo(late.undo), [409, 'cannotUndo']);
  const last = await change('POST', 'expenses/2030/food', { month: 1, amount: 9 });
  await change('POST', 'years/2031/plan', {});
  await change('POST', 'years/2030/close', {});
  assert.deepEqual(await undo(last.undo), [409, 'cannotUndo']);
  assert.equal((await send(`${url}/api/preferences`, 'PUT', { theme: 'dark' })).headers.get('X-Undo'), null);
});

test('a year with expenses only can be closed too', async (t) => {
  const { url, store } = await startApp(t, { today: '2031-01-01' });
  await store.addFood(2030, { month: 0, amount: 1 });
  await send(`${url}/api/years/2031/plan`, 'POST', {});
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
  assert.deepEqual([status, saved], [201, { id: saved.id, ...refuel, payerId: null }]);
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
  assert.deepEqual((await readdir(path.join(dataDir, 'years', '2030'))).sort(), ['vehicle-maintenance.json', 'vehicle-refuels.json']);
});
