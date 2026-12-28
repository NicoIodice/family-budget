import assert from 'node:assert/strict';
import { missingSetup, oldTariffs, servicesWithout } from '../public/js/household.js';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { billSlots, carsOf, kindsClash, monthsBetween } from '../public/js/household.js';
import { prepareCatalog } from '../server/catalog.js';
import { migrate } from '../server/migrate.js';
import { openStore } from '../server/open-store.js';
import { createStore } from '../server/store.js';
import { createMemoryStorage, dummyCar, dummyHouse, dummyTariff, dummyYear } from './helpers/dummy.js';

const newStore = () => createStore(createMemoryStorage());
const refuses = async (cases) => {
  for (const [action, code] of cases) await assert.rejects(action(), (error) => error.message === code, code);
};

test('a house and a car need a member, and a contract needs a house', async () => {
  const store = newStore();
  const house = { name: 'Casa', ownership: 'owned', paysCondominium: true, residents: ['x'] };
  await refuses([
    [() => store.addHouseholdItem('houses', house), 'needMember'],
    [() => store.addHouseholdItem('cars', { make: 'A', model: 'B', year: 2010, fuels: ['petrol'] }), 'needMember'],
    [() => store.addHouseholdItem('contracts', { houseId: 'x', kind: 'water', provider: 'A', from: '2030-01-01' }), 'needHouse'],
    [() => store.addHouseholdItem('other', {}), 'notFound'],
    [() => store.addHouseholdItem('members', { name: 'Ana' }), 'notFound'],
  ]);
  const ana = await store.addMember({ name: 'Ana' });
  await refuses([
    [() => store.addHouseholdItem('houses', { ...house, residents: [] }), 'residentMissing'],
    [() => store.addHouseholdItem('houses', house), 'memberNotFound'],
    [() => store.addHouseholdItem('houses', { ...house, residents: [ana.id], from: '2030-02-01', to: '2030-01-01' }), 'invalidPeriod'],
  ]);
  const saved = await store.addHouseholdItem('houses', { ...house, residents: [ana.id] });
  await refuses([
    [() => store.addHouseholdItem('houses', { ...house, name: 'casa', residents: [ana.id] }), 'duplicateHouse'],
    [() => store.updateHouseholdItem('houses', 'other', { ...house, residents: [ana.id] }), 'entryNotFound'],
    [() => store.removeMember(ana.id), 'memberInUse'],
  ]);
  await store.removeHouseholdItem('houses', saved.id);
  await store.removeMember(ana.id);
});

test('tariffs belong to a house, and the first house gets those saved before it', async () => {
  const storage = createMemoryStorage();
  await storage.write('tariffs/water', { schemaVersion: 1, supply: 'water', tariffs: [{ id: 't', ...dummyTariff('water', '2030-01-01') }] });
  const store = createStore(storage);
  const owners = async () => (await store.getTariffs()).water.map((tariff) => tariff.houseId ?? null);
  await store.addMember({ name: 'Ana' });
  const residents = (await store.getMembers()).map(({ id }) => id);
  const add = (name) => store.addHouseholdItem('houses', { name, description: ' Perto do rio ', ownership: 'rented', paysCondominium: false, residents });
  const first = await add('A');
  assert.equal(first.description, 'Perto do rio');
  assert.deepEqual(await owners(), [first.id]);
  await store.removeHouseholdItem('houses', first.id); // the only house: they wait for the next one
  assert.deepEqual(await owners(), [null]);
  const [next, other] = [await add('B'), await add('C')];
  assert.deepEqual(await owners(), [next.id]);
  await refuses([[() => store.removeHouseholdItem('houses', next.id), 'houseHasTariffs']]);
  await store.removeHouseholdItem('houses', other.id);
});

test('two contracts of the same service cannot be valid on the same day', async () => {
  const store = newStore();
  const { id: houseId } = await dummyHouse(store); // energy, water and telecom since 2000
  const contract = { houseId, kind: 'mobile', provider: 'A', from: '2030-01-01', to: '2030-06-30' };
  await store.addHouseholdItem('contracts', contract);
  await store.addHouseholdItem('contracts', { ...contract, provider: 'B', from: '2030-07-01', to: null });
  await refuses([
    [() => store.addHouseholdItem('contracts', { ...contract, from: '2030-06-30' }), 'duplicateContract'],
    [() => store.addHouseholdItem('contracts', { ...contract, kind: 'gas' }), 'duplicateContract'], // already in the joint one
    [() => store.addHouseholdItem('contracts', { ...contract, kind: 'other' }), 'invalidContract'],
    [() => store.addHouseholdItem('contracts', { ...contract, provider: ' ' }), 'invalidContract'],
    [() => store.addHouseholdItem('contracts', { ...contract, from: null }), 'invalidDate'],
  ]);
  assert.deepEqual([kindsClash('energy', 'gas'), kindsClash('gas', 'electricity'), kindsClash('water', 'water')], [true, false, true]);
});

test('what has bills, readings or costs is not removed', async () => {
  const store = newStore();
  const house = await dummyHouse(store);
  const car = await dummyCar(store);
  const { contracts } = await store.getHousehold();
  const water = contracts.find((contract) => contract.kind === 'water');
  const { id } = await store.addReading('water', { houseId: house.id, date: '2030-01-01', billMonth: '2030-03', values: { water: 1 } });
  await store.addCarEntry('refuels', { carId: car.id, fuel: 'lpg', date: '2030-01-01', month: '2030-01', km: 1, price: null, amount: 1 });
  await refuses([
    [() => store.removeHouseholdItem('contracts', water.id), 'contractInUse'],
    [() => store.removeHouseholdItem('houses', house.id), 'houseInUse'],
    [() => store.removeHouseholdItem('cars', car.id), 'carInUse'],
    [() => store.updateHouseholdItem('cars', car.id, { ...car, fuels: ['petrol'] }), 'fuelInUse'],
  ]);
  await store.removeReading('water', id);
  for (const contract of contracts) await store.removeHouseholdItem('contracts', contract.id);
  await store.removeHouseholdItem('houses', house.id);
});

test('a car keeps what makes sense, and one member can own several', async () => {
  const store = newStore();
  const car = await dummyCar(store, { version: ' 1.2 ', fuels: ['electric', 'petrol'], plugIn: true, lpgSince: 2015, plate: '00aa00' });
  assert.deepEqual([car.name, car.fuels, car.plugIn, car.lpgSince, car.plate, car.limits], ['Marca A 1.2', ['petrol', 'electric'], true, null, '00-AA-00', {}]);
  await dummyCar(store, { fuels: ['electric'], plugIn: true });
  await refuses([
    [() => dummyCar(store, { plate: '00-AA-00' }), 'duplicatePlate'], [() => dummyCar(store, { plate: 'x' }), 'invalidPlate'],
    [() => dummyCar(store, { ownerId: 'other' }), 'carOwnerMissing'], [() => dummyCar(store, { model: '' }), 'invalidCar'],
    [() => dummyCar(store, { fuels: [] }), 'carFuelMissing'], [() => dummyCar(store, { fuels: ['lpg'] }), 'gasNeedsFuel'], [() => dummyCar(store, { limits: { oil: 0 } }), 'invalidKm'],
  ]);
  const { cars } = await store.getHousehold();
  assert.deepEqual([cars.length, new Set(cars.map(({ ownerId }) => ownerId)).size, cars[1].plugIn], [2, 1, false]);
  assert.deepEqual(carsOf({ residents: ['nobody'] }, cars), []);
});

test('the bills of a year come from the contracts valid in it, or from amounts already there', () => {
  const house = { id: 'a', paysCondominium: true, from: '2030-03-10', to: null, residents: [] };
  const contract = (kind, provider, from, to = null) => ({ houseId: 'a', kind, provider, from, to });
  const contracts = [contract('water', 'B', '2030-05-01'), contract('water', 'A', '2029-01-01', '2030-04-30'), contract('gas', 'C', '2028-01-01', '2028-12-31')];
  const slots = (year, ...data) => billSlots(year, { houses: [house], contracts }, ...data).map(({ key, providers, active }) => [key, providers.join(), active.filter(Boolean).length]);
  assert.deepEqual(slots(2030), [['water-a', 'A,B', 12], ['condominium-a', '', 10]]);
  assert.deepEqual(slots(2029), [['water-a', 'A', 12]]);
  assert.deepEqual(slots(2029, { bills: { 'gas-a': { months: [{ amount: 0 }] } } }), [['gas-a', 'C', 0], ['water-a', 'A', 12]]);
  assert.deepEqual(monthsBetween(2030, { from: '2030-11-30', to: null }).indexOf(true), 10);
});

test('companies and models typed by hand are remembered, also when the list of the application changes', async () => {
  const storage = createMemoryStorage();
  await prepareCatalog(storage);
  const store = createStore(storage);
  const house = await dummyHouse(store);
  await dummyCar(store, { make: 'fiat', model: 'Modelo Novo' });
  const find = async () => (await store.getCatalog()).providers.filter(({ name }) => name === 'Águas Exemplo');
  assert.deepEqual((await find())[0].kinds, ['water']);
  assert.ok((await store.getCatalog()).makes.Fiat.includes('Modelo Novo'));
  await storage.update('catalog/providers', (saved) => ({ ...saved, version: 0 }));
  await prepareCatalog(storage);
  assert.equal((await find()).length, 1);
  assert.ok((await store.getCatalog()).providers.length > 300 && house);
});

test('a folder of the earlier version is converted once, with a copy of everything', async () => {
  const storage = createMemoryStorage();
  const refuel = { id: 'r', carId: 'c', fuel: 'petrol', date: '2029-12-28', month: '2030-01', km: 5, price: null, amount: 1 };
  const old = {
    config: { schemaVersion: 1, members: [{ id: 'm', name: 'Ana' }], owners: { 'revenues:x': 'm' }, closedYears: [2029], preferences: { language: 'en' } },
    'years/2029': dummyYear(2029),
    'years/2030': dummyYear(2030),
    'expenses/2030/food': { schemaVersion: 1, year: 2030, table: 'food', entries: [{ id: 'a', month: 0, amount: 5, date: null, description: '' }] },
    'expenses/2030/water': { schemaVersion: 1, months: [] },
    'car/cars': { schemaVersion: 1, cars: [{ id: 'c', name: 'Carro', year: 2010, fuels: ['petrol'], notes: '', limits: {} }] },
    'car/refuels': { schemaVersion: 1, refuels: [refuel, { ...refuel, id: 's', month: '2029-12' }] },
    'tariffs/water': { schemaVersion: 1, supply: 'water', tariffs: [] },
  };
  for (const [key, value] of Object.entries(old)) await storage.write(key, value);
  const { backup, left } = await migrate(storage, new Date('2031-01-02T03:04:05Z'));
  assert.equal(backup, 'backup/2031-01-02T03-04-05');
  assert.deepEqual(left, ['expenses/2030/water']);
  for (const [key, value] of Object.entries(old)) assert.deepEqual(await storage.read(`${backup}/${key}`), value);
  assert.deepEqual((await storage.keys('')).filter((key) => !key.startsWith('backup/')), [
    'config', 'expenses/2030/water', 'household/cars', 'household/members', 'tariffs/water',
    'years/2029/car-refuels', 'years/2029/overview', 'years/2030/car-refuels', 'years/2030/food', 'years/2030/overview']);

  const store = createStore(storage);
  assert.deepEqual(await store.listYears(), [2029, 2030]);
  assert.deepEqual(await store.getYear(2030), dummyYear(2030));
  const config = await store.getConfig();
  assert.deepEqual([config.members, config.owners, config.closedYears, config.preferences.language], [[{ id: 'm', name: 'Ana' }], { 'revenues:x': 'm' }, [2029], 'en']);
  assert.equal((await store.getCar()).refuels.length, 2);
  assert.equal((await store.getExpenses(2030)).food.entries[0].amount, 5);
  assert.equal((await migrate(storage)).backup, null);
});

test('a new data folder gets the lists of companies and vehicles', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'family-budget-'));
  await openStore(dataDir);
  assert.deepEqual(await readdir(dataDir, { recursive: true }), ['catalog', path.join('catalog', 'providers.json'), path.join('catalog', 'vehicles.json')]);
});

test('what the bills depend on is checked in order, for rented and owned houses', () => {
  const today = '2030-12-28';
  const none = { water: [], electricity: [], gas: [] };
  const base = { members: [], houses: [], contracts: [], cars: [], tariffs: none, noCar: false };
  const check = (change) => missingSetup({ ...base, ...change }, today);
  assert.deepEqual(check({}), ['members', 'houses', 'tariffs', 'cars']);
  assert.deepEqual(check({ members: [{}], tariffs: { ...none, water: [{ houseId: null }] }, noCar: true }), ['houses']);

  const house = { id: 'a', from: null, to: null };
  const contract = { houseId: 'a', kind: 'water', from: '2029-01-01', to: null };
  const ready = { members: [{}], houses: [house], contracts: [contract], cars: [{}], tariffs: { ...none, water: [{ houseId: 'a', from: '2029-01-01' }] } };
  assert.deepEqual(check(ready), []);
  assert.deepEqual(check({ ...ready, tariffs: none }), ['tariffs']);
  // A contract that ended is not enough. A house that was left needs nothing.
  assert.deepEqual(check({ ...ready, contracts: [{ ...contract, to: '2030-06-30' }] }), ['contracts']);
  assert.deepEqual(check({ ...ready, houses: [house, { id: 'b', to: '2030-01-31' }] }), []);
  for (const ownership of ['rented', 'owned']) {
    assert.deepEqual(check({ ...ready, houses: [house, { id: 'b', to: null, ownership }] }), ['contracts']);
  }

  assert.deepEqual(oldTariffs(2031, ready, '2031-01-05'), ['water']);
  assert.deepEqual(oldTariffs(2029, ready, '2029-01-05'), []);
});

test('services without a contract are known month by month', () => {
  const contracts = [
    { houseId: 'a', kind: 'energy', from: '2029-01-01', to: '2030-10-31' }, { houseId: 'a', kind: 'water', from: '2029-01-01', to: null },
    { houseId: 'a', kind: 'telecom', from: '2029-01-01', to: null }, { houseId: 'a', kind: 'mobile', from: '2029-01-01', to: null },
  ];
  const without = servicesWithout(2030, { houses: [{ id: 'a', from: null, to: '2030-11-30' }], contracts });
  assert.deepEqual(without.map(({ service, months }) => [service, months]), [['electricity', [10]], ['gas', [10]]]);
});
