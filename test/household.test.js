import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { monthsInUse } from '../public/js/car.js';
import { amountKindsOf, ADDRESS_TEXTS, amountNow, amountPeriods, billSlots, carsOf, emptyAddress, emptyTaxRecord, expectedAmounts, houseOf, houseStatus, loanOf, placeOptions, kindsClash, missingSetup, monthsBetween, oldTariffs, rentIncomeLines, servicesWithout } from '../public/js/household.js';
import { fullName, initialsOf } from '../public/js/members.js';
import { DISTRICTS, prepareCatalog, withPlaceCodes } from '../server/catalog.js';
import { closingOf } from '../server/closing.js';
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
  const house = { name: 'Casa', type: 'house', ownership: 'owned', paysCondominium: true, residents: ['x'] };
  await refuses([
    [() => store.addHouseholdItem('houses', house), 'needMember'],
    [() => store.addHouseholdItem('cars', { kind: 'car', electrification: 'none', make: 'A', model: 'B', year: 2010, fuels: ['petrol'] }), 'needMember'],
    [() => store.addHouseholdItem('contracts', { houseId: 'x', kind: 'water', provider: 'A', from: '2030-01-01' }), 'needHouse'],
    [() => store.addHouseholdItem('other', {}), 'notFound'],
    [() => store.addHouseholdItem('members', { name: 'Ana' }), 'notFound'],
  ]);
  const ana = await store.addMember({ name: 'Ana' });
  await refuses([
    [() => store.addHouseholdItem('houses', { ...house, residents: [] }), 'residentMissing'],
    [() => store.addHouseholdItem('houses', house), 'memberNotFound'],
    [() => store.addHouseholdItem('houses', { ...house, type: 'castle' }), 'propertyTypeMissing'],
    [() => store.addHouseholdItem('houses', { ...house, ownership: 'lent' }), 'invalidHouse'],
    [() => store.addHouseholdItem('houses', { ...house, ownership: 'rented', residents: [ana.id], from: '2030-02-01', to: '2030-01-01' }), 'invalidPeriod'],
  ]);
  const saved = await store.addHouseholdItem('houses', { ...house, residents: [ana.id] });
  await refuses([
    [() => store.addHouseholdItem('houses', { ...house, name: 'casa', residents: [ana.id] }), 'duplicateHouse'],
    [() => store.updateHouseholdItem('houses', 'other', { ...house, residents: [ana.id] }), 'entryNotFound'],
    [() => store.removeMember(ana.id), 'memberInUse'],
  ]);
  await refuses([[() => store.removeHouseholdItem('houses', saved.id), 'houseStays']]); // a property never leaves the profile
});

test('only a family with members can say it has no vehicle', async () => {
  const store = newStore();
  const noCar = async () => (await store.getConfig()).preferences.noCar;
  await refuses([[() => store.updatePreferences({ noCar: true }), 'needMember']]);
  await store.updatePreferences({ noCar: false, theme: 'dark' });
  const [ana, rui] = [await store.addMember({ name: 'Ana' }), await store.addMember({ name: 'Rui' })];
  await store.updatePreferences({ noCar: true });
  await store.removeMember(ana.id);
  assert.equal(await noCar(), true);
  await store.removeMember(rui.id); // without members the answer is forgotten
  assert.equal(await noCar(), false);
});

test('tariffs belong to a house, and the first house gets those saved before it', async () => {
  const storage = createMemoryStorage();
  await storage.write('tariffs/water', { schemaVersion: 1, supply: 'water', tariffs: [{ id: 't', ...dummyTariff('water', '2030-01-01') }] });
  const store = createStore(storage);
  const owners = async () => (await store.getTariffs()).water.map((tariff) => tariff.houseId ?? null);
  await store.addMember({ name: 'Ana' });
  const residents = (await store.getMembers()).map(({ id }) => id);
  const add = (name) => store.addHouseholdItem('houses', { name, description: ' Perto do rio ', type: 'villa', ownership: 'rented', paysCondominium: false, residents });
  const first = await add('A');
  assert.equal(first.description, 'Perto do rio');
  assert.deepEqual(await owners(), [first.id]);
  await add('B');
  assert.deepEqual(await owners(), [first.id]);
});

test('two contracts of the same service cannot be valid on the same day', async () => {
  const store = newStore();
  const { id: houseId, residents: [holderId] } = await dummyHouse(store); // energy, water and telecom since 2000
  const contract = { houseId, memberId: holderId, kind: 'mobile', provider: 'A', holderId, from: '2030-01-01', to: '2030-06-30' };
  await store.addHouseholdItem('contracts', contract);
  await store.addHouseholdItem('contracts', { ...contract, provider: 'B', from: '2030-07-01', to: null });
  await refuses([
    [() => store.addHouseholdItem('contracts', { ...contract, from: '2030-06-30' }), 'duplicatePhone'],
    [() => store.addHouseholdItem('contracts', { ...contract, kind: 'gas' }), 'duplicateContract'], // already in the joint one
    [() => store.addHouseholdItem('contracts', { ...contract, kind: 'other' }), 'invalidContract'],
    [() => store.addHouseholdItem('contracts', { ...contract, provider: ' ' }), 'invalidContract'],
    [() => store.addHouseholdItem('contracts', { ...contract, from: null }), 'invalidDate'],
    [() => store.addHouseholdItem('contracts', { ...contract, holderId: undefined }), 'holderMissing'],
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
    [() => store.removeHouseholdItem('houses', house.id), 'houseStays'],
    [() => store.removeHouseholdItem('cars', car.id), 'carInUse'],
    [() => store.updateHouseholdItem('cars', car.id, { ...car, fuels: ['petrol'] }), 'fuelInUse'],
  ]);
  await store.removeReading('water', id);
  for (const contract of contracts) await store.removeHouseholdItem('contracts', contract.id);
});

test('a vehicle keeps what its registration certificate says', async () => {
  const store = newStore();
  const registration = {
    date: '2010-03-15', color: 'Azul e Outra', category: 'light', engineSize: 1200, chassis: 'xxx 0000000000 0001', power: 40.5, voltage: null,
    grossWeight: 1500, towingWeight: 700, co2: 150, co2Method: 'NEDC', wankel: false,
  };
  const car = await dummyCar(store, { model: 'MODELO (1A)', registration, notes: 'GPL-REG 00 (VEIC.ADAPTADO) - RESERV. N. 0000001' });
  assert.deepEqual(car.registration, { ...registration, chassis: 'XXX00000000000001' });
  assert.equal(car.notes, 'GPL-REG 00 (VEIC.ADAPTADO) - RESERV. N. 0000001');
  assert.equal((await dummyCar(store, { year: 1999, registration: { date: '2012-01-02' } })).year, 2012); // the date says the year
  const empty = Object.fromEntries(Object.keys(registration).map((name) => [name, ['color', 'chassis'].includes(name) ? '' : null]));
  assert.deepEqual((await dummyCar(store)).registration, empty); // everything is optional
  assert.deepEqual((await dummyCar(store, { kind: 'bicycle', fuels: [], registration })).registration, empty);
  const wrong = (change) => () => dummyCar(store, { registration: { ...registration, ...change } });
  await refuses([
    [wrong({ date: '2010-02-30' }), 'invalidRegistrationDate'], [wrong({ date: '2999-01-01' }), 'invalidRegistrationDate'], [wrong({ chassis: 'A1' }), 'invalidChassis'],
    [wrong({ engineSize: 1200.5 }), 'invalidEngineSize'], [wrong({ power: -1 }), 'invalidPower'], [wrong({ voltage: '12' }), 'invalidVoltage'],
    [wrong({ grossWeight: 1e6 }), 'invalidGrossWeight'], [wrong({ towingWeight: -1 }), 'invalidTowingWeight'], [wrong({ co2: 1e5 }), 'invalidCo2'],
    [wrong({ category: 'x' }), 'invalidRequest'], [wrong({ co2Method: 'x' }), 'invalidRequest'], [wrong({ wankel: 'no' }), 'invalidRequest'],
    [() => dummyCar(store, { registration: 'x' }), 'invalidCar'],
  ]);
});

test('a vehicle does not need a house, and one that was scrapped keeps its costs and takes no more', async () => {
  const store = newStore();
  const car = await dummyCar(store);
  const other = await dummyCar(store, { model: 'B' });
  assert.equal(car.endedOn, null);
  const refuel = (carId, date) => store.addCarEntry('refuels', { carId, fuel: 'petrol', date, month: date.slice(0, 7), km: 100, price: null, amount: 20 });
  const repair = (carId, date) => store.addCarEntry('maintenance', { carId, type: 'repair', date, month: date.slice(0, 7), amount: 50 });
  await refuel(car.id, '2020-05-10');
  const end = (change) => store.updateHouseholdItem('cars', car.id, { ...car, endedOn: '2020-06-30', endReason: 'scrapped', ...change });
  await refuses([
    [() => end({ endedOn: null }), 'endIncomplete'], [() => end({ endReason: null }), 'endIncomplete'], [() => end({ endReason: 'x' }), 'invalidRequest'],
    [() => end({ endedOn: '2001-01-01' }), 'invalidEndDate'], [() => end({ endedOn: '2020-05-09' }), 'entriesAfterEnd'],
    [() => refuel(undefined, '2020-05-10'), 'carNotFound'], // a cost always has a vehicle
  ]);
  await end();
  await repair(car.id, '2020-06-30');
  await refuses([[() => refuel(car.id, '2020-07-01'), 'carEnded'], [() => repair(car.id, '2020-07-01'), 'carEnded'], [() => store.removeHouseholdItem('cars', car.id), 'carInUse']]);
  await refuel(other.id, '2020-07-01');
  const saved = await store.getCar();
  assert.deepEqual([saved.cars.length, saved.refuels.length, saved.maintenance.length], [2, 2, 1]);
  await end({ endedOn: null, endReason: null }); // it was a mistake
  await refuel(car.id, '2020-07-01');
});

test('vehicles saved before the registration certificate get its empty fields', async () => {
  const storage = createMemoryStorage();
  await storage.write('household/vehicles', { schemaVersion: 1, vehicles: [{ id: 'a', kind: 'car', electrification: 'none', name: 'A', fuels: ['petrol'] }] });
  assert.equal((await migrate(storage)).changed, 1);
  const saved = await storage.read('household/vehicles');
  assert.deepEqual([saved.schemaVersion, saved.vehicles[0].name, saved.vehicles[0].registration.date, saved.vehicles[0].registration.color, saved.vehicles[0].endedOn], [3, 'A', null, '', null]);
  assert.equal(await migrate(storage), null);
});

test('a car keeps what makes sense, and one member can own several', async () => {
  const store = newStore();
  const car = await dummyCar(store, { version: ' 1.2 ', electrification: 'phev', fuels: ['petrol'], lpgSince: 2015, plate: '00aa00' });
  assert.deepEqual([car.name, car.fuels, car.electrification, car.lpgSince, car.plate, car.limits], ['Marca A 1.2', ['petrol', 'electric'], 'phev', null, '00-AA-00', {}]);
  await dummyCar(store, { electrification: 'bev', fuels: ['petrol'] });
  const bicycle = await dummyCar(store, { kind: 'bicycle', fuels: [], plate: 'x1' });
  assert.deepEqual([bicycle.fuels, bicycle.plate], [[], 'x1']);
  await refuses([
    [() => dummyCar(store, { plate: '00-AA-00' }), 'duplicatePlate'], [() => dummyCar(store, { plate: 'x' }), 'invalidPlate'],
    [() => dummyCar(store, { ownerId: 'other' }), 'carOwnerMissing'], [() => dummyCar(store, { model: '' }), 'invalidCar'],
    [() => dummyCar(store, { fuels: [] }), 'carFuelMissing'], [() => dummyCar(store, { kind: 'plane' }), 'vehicleKindMissing'],
    [() => dummyCar(store, { kind: 'bicycle', electrification: 'hev' }), 'vehicleKindMissing'], [() => dummyCar(store, { fuels: [], electrification: 'hev' }), 'carFuelMissing'], [() => dummyCar(store, { fuels: ['lpg'] }), 'gasNeedsFuel'], [() => dummyCar(store, { limits: { oil: 0 } }), 'invalidKm'],
  ]);
  const { cars } = await store.getHousehold();
  assert.deepEqual([cars.length, new Set(cars.map(({ ownerId }) => ownerId)).size, cars[1].fuels], [3, 1, ['electric']]);
  assert.deepEqual(carsOf({ residents: ['nobody'] }, cars), []);
});

test('the bills of a year come from the contracts valid in it, or from amounts already there', () => {
  const house = { id: 'a', paysCondominium: true, from: '2030-03-10', to: null, residents: [] };
  const contract = (kind, provider, from, to = null) => ({ houseId: 'a', kind, provider, from, to });
  const contracts = [contract('water', 'B', '2030-05-01'), contract('water', 'A', '2029-01-01', '2030-04-30'), contract('gas', 'C', '2028-01-01', '2028-12-31')];
  const amounts = [{ houseId: 'a', kind: 'condominium', amount: 5, from: '2030-03-01', to: null }];
  const slots = (year, ...data) => billSlots(year, { houses: [house], contracts, amounts }, ...data).map(({ key, providers, active }) => [key, providers.join(), active.filter(Boolean).length]);
  assert.deepEqual(slots(2030), [['water-a', 'A,B', 12], ['condominium-a', '', 10]]);
  assert.deepEqual(slots(2029), [['water-a', 'A', 12]]);
  // To pay a condominium is not enough: it is there when its amount is defined, or when it has bills.
  const withoutAmount = (...data) => billSlots(2030, { houses: [house], contracts: [] }, ...data).map(({ key }) => key);
  assert.deepEqual([withoutAmount(), withoutAmount({ bills: { 'condominium-a': { months: [{ amount: 5 }] } } })], [[], ['condominium-a']]);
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
  await dummyCar(store, { kind: 'motorcycle', make: 'honda', model: 'Mota Nova' });
  await storage.update('catalog/vehicles', (saved) => ({ ...saved, version: 0 }));
  await prepareCatalog(storage);
  const { makes, others } = await store.getCatalog();
  assert.deepEqual([others.motorcycle.Honda, makes.Honda.includes('Mota Nova'), makes.Fiat.includes('Modelo Novo')], [['Mota Nova'], false, true]);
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
    'expenses/2030/water', 'household/members', 'household/vehicles', 'settings/application', 'settings/budget', 'tariffs/water',
    'years/2029/overview', 'years/2029/vehicle-refuels', 'years/2030/food', 'years/2030/overview', 'years/2030/vehicle-refuels']);

  const store = createStore(storage);
  assert.deepEqual(await store.listYears(), [2029, 2030]);
  assert.deepEqual(await store.getYear(2030), dummyYear(2030));
  const config = await store.getConfig();
  assert.deepEqual([config.members, config.owners, config.closedYears, config.preferences.language], [[{ id: 'm', name: 'Ana', firstName: 'Ana', lastName: '', nickname: '', nif: null, gender: null, taxRole: null, endedOn: null, endReason: null, occupations: [], socialSecurity: null, civilStatus: null, relatives: [] }], { 'revenues:x': 'm' }, [2029], 'en']);
  assert.equal((await store.getCar()).refuels.length, 2);
  assert.equal((await store.getExpenses(2030)).food.entries[0].amount, 5);
  assert.equal((await migrate(storage)).backup, null);
});

test('a folder where the settings were together is converted, with its closed years', async () => {
  const storage = createMemoryStorage();
  const car = (id, fuels, plugIn = false) => ({ id, ownerId: 'm', name: id, year: 2020, fuels, plugIn, limits: {} });
  const cars = [car('a', ['petrol', 'lpg']), car('b', ['petrol', 'electric']), car('c', ['diesel', 'electric'], true), car('d', ['electric'])];
  const house = { id: 'h', name: 'Casa', ownership: 'owned', paysCondominium: true, residents: ['m'], from: null, to: null };
  const members = [{ id: 'm', name: 'Ana' }];
  const old = {
    config: { schemaVersion: 2, owners: { 'revenues:x': 'm' }, closedYears: [2029], preferences: { language: 'en', theme: 'dark', cards: { car: ['alerts'] }, noCar: true, tariffsChecked: 2030 } },
    'household/members': { schemaVersion: 1, members },
    'household/houses': { schemaVersion: 1, houses: [house] },
    'household/cars': { schemaVersion: 1, cars },
    'years/2029/closing': { schemaVersion: 1, year: 2029, members, owners: {}, houses: [house], contracts: [], cars, readings: {}, refuels: [] },
    'years/2029/car-maintenance': { schemaVersion: 1, year: 2029, entries: [] },
  };
  for (const [key, value] of Object.entries(old)) await storage.write(key, value);
  const { backup } = await migrate(storage);
  for (const [key, value] of Object.entries(old)) assert.deepEqual(await storage.read(`${backup}/${key}`), value);
  assert.deepEqual((await storage.keys('')).filter((key) => !key.startsWith('backup/')), [
    'household/members', 'household/properties', 'household/vehicles', 'settings/application', 'settings/budget', 'years/2029/closing', 'years/2029/vehicle-maintenance']);
  assert.deepEqual(await storage.read('settings/budget'), { schemaVersion: 1, owners: { 'revenues:x': 'm' }, closedYears: [2029], noCar: true, tariffsChecked: 2030 });
  assert.deepEqual(await storage.read('settings/application'), { schemaVersion: 1, language: 'en', theme: 'dark', cards: { car: ['alerts'] } });

  const store = createStore(storage);
  const closing = await store.getClosing(2029);
  for (const list of [(await store.getHousehold()).cars, closing.cars]) {
    assert.deepEqual(list.map(({ kind, electrification, fuels }) => [kind, electrification, fuels.join()]),
      [['car', 'none', 'petrol,lpg'], ['car', 'hev', 'petrol'], ['car', 'phev', 'diesel,electric'], ['car', 'bev', 'electric']]);
    assert.ok(list.every((item) => !('plugIn' in item)));
  }
  assert.deepEqual([closing.schemaVersion, closing.amounts, closing.houses[0].type, closing.members[0].taxRole], [6, [], null, null]);
  assert.deepEqual([closing.charges, closing.incomes], [[], []]);
  assert.deepEqual((await store.getHousehold()).houses, [{ owners: [], mainHome: false, purchasePrice: null, address: emptyAddress(), taxRecord: emptyTaxRecord(), type: null, ...house }]);
  assert.equal((await store.getMembers())[0].nif, null);
  assert.equal(await migrate(storage), null);
});

test('a member is shown by the nickname or, without one, by the first and the last name', async () => {
  const store = newStore();
  const ana = await store.addMember({ firstName: ' Ana ', lastName: 'dos Exemplos', nickname: '' });
  assert.deepEqual([ana.name, initialsOf(ana), fullName(ana)], ['Ana dos Exemplos', 'AE', 'Ana dos Exemplos']);
  const other = { firstName: 'Ana', lastName: 'dos Exemplos' };
  await assert.rejects(store.addMember(other), /duplicateName/); // a nickname tells them apart
  const nina = await store.addMember({ ...other, nickname: 'Nina' });
  assert.deepEqual([nina.name, initialsOf(nina), fullName(nina)], ['Nina', 'AE', 'Ana dos Exemplos (Nina)']);
  assert.equal((await store.updateMember(nina.id, { ...nina, lastName: 'Teste', nickname: '' })).name, 'Ana Teste');
  assert.deepEqual([{ firstName: 'Ana', lastName: '' }, { firstName: 'É' }, {}].map(initialsOf), ['AN', 'É', '']); // never more than two letters
  // The last name is needed, except to change something else of who was saved without it.
  for (const save of [() => store.addMember({ firstName: 'Eva', lastName: ' ' }), () => store.updateMember(nina.id, { ...nina, lastName: '' })]) await assert.rejects(save(), /invalidLastName/);
  const old = await store.addMember({ name: 'Rui' });
  assert.deepEqual((await store.updateMember(old.id, { ...old, occupations: ['inactive'] })).lastName, '');
  for (const input of [{ firstName: ' ', lastName: 'Exemplo' }, { firstName: 'Eva', lastName: 'Exemplo', nickname: 'x'.repeat(41) }]) await assert.rejects(store.addMember(input), /invalidName/);
});

test('properties and members saved before the data of the tax office get it empty', async () => {
  const storage = createMemoryStorage();
  await storage.write('household/members', { schemaVersion: 2, members: [{ id: 'm', name: 'Ana Dias Exemplo', gender: 'female', taxRole: null }] });
  await storage.write('household/properties', { schemaVersion: 1, properties: [{ id: 'h', name: 'Casa', type: 'house' }] });
  assert.ok((await migrate(storage)).backup);
  assert.deepEqual((await storage.read('household/members')).members, [{ id: 'm', name: 'Ana Dias Exemplo', firstName: 'Ana', lastName: 'Dias Exemplo', nickname: '', nif: null, gender: 'female', taxRole: null, endedOn: null, endReason: null, occupations: [], socialSecurity: null, civilStatus: null, relatives: [] }]);
  const [{ owners, mainHome, address, taxRecord }] = (await storage.read('household/properties')).properties;
  assert.deepEqual([owners, mainHome, address, taxRecord], [[], false, emptyAddress(), emptyTaxRecord()]);
  assert.equal(await migrate(storage), null);
});

test('the tax number of a member is checked, and belongs to one member', async () => {
  const store = newStore();
  const ana = await store.addMember({ name: 'Ana', nif: ' 123 456 789 ' });
  assert.equal(ana.nif, '123456789');
  assert.equal((await store.addMember({ name: 'Rui' })).nif, null);
  await refuses([
    ...['123456788', '12345678', '500000000', 'abc'].map((nif) => [() => store.addMember({ name: 'Eva', nif }), 'invalidNif']),
    [() => store.addMember({ name: 'Eva', nif: '123456789' }), 'duplicateNif'],
  ]);
  assert.equal((await store.updateMember(ana.id, { ...ana, name: 'Ana B' })).nif, '123456789');
});

test('a property keeps what its tax document says', async () => {
  const store = newStore();
  const { id } = await store.addMember({ name: 'Ana' });
  const house = { name: 'Casa', type: 'house', ownership: 'owned', paysCondominium: false, residents: [id] };
  const taxRecord = { initialValue: 1000.5, taxValue: 0, buildingId: 'U-1', buildingType: 'urban', article: '12', fraction: 'A', floor: '1.º', matrixYear: 1999 };
  const saved = await store.addHouseholdItem('houses', { ...house, taxRecord });
  assert.deepEqual(saved.taxRecord, taxRecord);
  const wrong = (change) => () => store.updateHouseholdItem('houses', saved.id, { ...saved, taxRecord: { ...taxRecord, ...change } });
  await refuses([
    [wrong({ initialValue: -1 }), 'invalidPropertyValue'], [wrong({ taxValue: '5' }), 'invalidPropertyValue'], [wrong({ buildingType: 'x' }), 'invalidRequest'],
    [wrong({ matrixYear: 1800 }), 'invalidMatrixYear'], [wrong({ matrixYear: 3000 }), 'invalidMatrixYear'], [wrong({ article: 'x'.repeat(21) }), 'invalidText'],
  ]);
  assert.deepEqual((await store.addHouseholdItem('houses', { ...house, name: 'Outra' })).taxRecord, emptyTaxRecord());
});

test('a property has owners of the family, an address, and may be the main home', async () => {
  const store = newStore();
  const [ana, rui] = [await store.addMember({ name: 'Ana' }), await store.addMember({ name: 'Rui' })];
  const house = { name: 'Casa', type: 'house', ownership: 'owned', paysCondominium: false, residents: [ana.id], owners: [rui.id, rui.id], mainHome: true, address: { street: ' Rua Exemplo, 1 ', postalCode: '0000 000', district: 'Lisboa' } };
  const saved = await store.addHouseholdItem('houses', house);
  assert.deepEqual([saved.owners, saved.mainHome, saved.address], [[rui.id], true, { ...emptyAddress(), street: 'Rua Exemplo, 1', postalCode: '0000-000', district: 'Lisboa' }]);
  const change = (values) => store.updateHouseholdItem('houses', saved.id, { ...house, ...values });
  await refuses([
    [() => change({ owners: ['x'] }), 'memberNotFound'], [() => change({ address: { postalCode: '123' } }), 'invalidPostalCode'],
    [() => store.removeMember(rui.id), 'memberInUse'], // only the owner, does not live there
  ]);
  assert.equal((await change({ address: { country: 'Espanha', postalCode: '123' } })).address.postalCode, '123');
  assert.deepEqual((await change({ ownership: 'rented' })).owners, []); // it belongs to the landlord
  assert.equal((await change({ ownership: 'letOut' })).mainHome, false);
  assert.deepEqual([{ ownership: 'owned', mainHome: true }, { ownership: 'owned' }, { ownership: 'letOut' }, { ownership: 'rented', mainHome: true }].map(houseStatus), ['main', 'owned', 'letOut', 'rented']);
});

test('the places of an address are inside each other', () => {
  const values = (options) => options.map(({ value }) => value);
  const municipalities = Object.values(DISTRICTS).flatMap(Object.values);
  assert.deepEqual([Object.keys(DISTRICTS).length, municipalities.length, municipalities.flat().length], [22, 308, 3259]);
  assert.ok(municipalities.flat().every((name) => name.length <= ADDRESS_TEXTS.parish));

  // Every place has a code, which is not repeated inside the one it belongs to.
  for (const places of [Object.keys(DISTRICTS), ...Object.values(DISTRICTS).map(Object.keys), ...municipalities]) {
    assert.ok(places.every((name) => /^[\dA-Z]{2} - \S/.test(name)));
    assert.equal(new Set(places.map((name) => name.slice(0, 2))).size, places.length);
  }

  const districts = { Norte: { Lagoa: ['A'], Vila: ['B', 'C'] }, Sul: { Lagoa: ['D'] } };
  const at = (district, municipality) => placeOptions(districts, { district, municipality });
  assert.deepEqual(values(at('Norte', '').municipalities), ['Lagoa', 'Vila']);
  assert.deepEqual(values(at('', '').municipalities), ['Lagoa', 'Lagoa', 'Vila']);
  assert.deepEqual([values(at('', 'Vila').parishes), at('', 'Vila').districtOf], [['B', 'C'], 'Norte']);
  assert.deepEqual([values(at('', 'Lagoa').parishes), at('', 'Lagoa').districtOf, values(at('Sul', 'Lagoa').parishes)], [['A', 'D'], null, ['D']]);
  assert.deepEqual([at('Norte', 'Outra').parishes, at('', '').parishes], [[], []]);
});

test('the addresses saved before get the codes of the tax office', async () => {
  const places = ({ district, municipality, parish }) => [district, municipality, parish];
  const convert = (district, municipality, parish, country = 'Portugal') => places(withPlaceCodes({ ...emptyAddress(), district, municipality, parish, country }));
  assert.deepEqual(convert('Lisboa', 'Sintra', 'Colares'), ['11 - Lisboa', '11 - Sintra', '05 - Colares']);
  assert.deepEqual(convert('11 - Lisboa', '11 - Sintra', '05 - Colares'), ['11 - Lisboa', '11 - Sintra', '05 - Colares']);
  assert.deepEqual(convert('Região Autónoma dos Açores', 'Lagoa', 'Cabouco'), ['21 - Ponta Delgada', '01 - Lagoa', '05 - Cabouco']);
  assert.deepEqual(convert('Região Autónoma da Madeira', 'Calheta', ''), ['22 - Funchal', '01 - Calheta', '']);
  assert.deepEqual(convert('Lisboa', 'Outro', 'Nome antigo'), ['11 - Lisboa', 'Outro', 'Nome antigo']);
  assert.deepEqual(convert('Lisboa', 'Sintra', 'Nome antigo'), ['11 - Lisboa', '11 - Sintra', 'Nome antigo']);
  assert.deepEqual(convert('', 'Lagoa', ''), ['', 'Lagoa', '']); // there are two
  assert.deepEqual(convert('Região Autónoma dos Açores', '', ''), ['Região Autónoma dos Açores', '', '']);
  assert.deepEqual(convert('Lisboa', 'Sintra', '', 'Espanha'), ['Lisboa', 'Sintra', '']);

  const storage = createMemoryStorage();
  await storage.write('household/properties', { schemaVersion: 2, properties: [{ id: 'h', name: 'Casa', address: { ...emptyAddress(), district: 'Lisboa', municipality: 'Sintra', country: 'Portugal' } }] });
  await migrate(storage);
  const { schemaVersion, properties } = await storage.read('household/properties');
  assert.deepEqual([schemaVersion, places(properties[0].address)], [4, ['11 - Lisboa', '11 - Sintra', '']]);
});

test('a closed year does not repeat the data of the tax office', () => {
  const closing = closingOf(2030, {
    config: { members: [{ id: 'm', name: 'Ana', nif: '123456789' }], owners: {} },
    household: { houses: [{ id: 'h', name: 'Casa', taxRecord: emptyTaxRecord(), address: emptyAddress() }], contracts: [], amounts: [], cars: [] }, readings: [], tariffs: {}, refuels: [],
  });
  assert.deepEqual([closing.members, closing.houses], [[{ id: 'm', name: 'Ana' }], [{ id: 'h', name: 'Casa' }]]);
});

test('only one member can be Taxpayer A, and only one Taxpayer B', async () => {
  const store = newStore();
  const ana = await store.addMember({ name: 'Ana', gender: 'female', taxRole: 'taxpayerA' });
  await store.addMember({ name: 'Eva', taxRole: 'dependent' });
  const rui = await store.addMember({ name: 'Rui', gender: 'male', taxRole: 'dependent' });
  await refuses([
    [() => store.updateMember(rui.id, { name: 'Rui', taxRole: 'taxpayerA' }), 'duplicateTaxRole'],
    [() => store.addMember({ name: 'Zé', gender: 'x' }), 'invalidRequest'], [() => store.addMember({ name: 'Zé', taxRole: 'x' }), 'invalidRequest'],
  ]);
  await store.updateMember(ana.id, { ...ana, name: 'Ana B' }); // keeps its own place
  assert.deepEqual((await store.getMembers()).map(({ gender, taxRole }) => [gender, taxRole]), [['female', 'taxpayerA'], [null, 'dependent'], ['male', 'dependent']]);
});

test('the end of a property that was bought is its sale, and only a home needs who lives in it', async () => {
  const store = newStore();
  const { id } = await store.addMember({ name: 'Ana' });
  const house = { name: 'A', type: 'house', ownership: 'owned', paysCondominium: false, residents: [id], from: '2030-01-01', to: '2030-12-31' };
  const add = async (change) => { const { residents, to } = await store.addHouseholdItem('houses', { ...house, ...change }); return [residents.length, to]; };
  assert.deepEqual(await add({}), [1, '2030-12-31']);
  assert.deepEqual(await add({ name: 'B', ownership: 'rented' }), [1, '2030-12-31']);
  assert.deepEqual(await add({ name: 'C', ownership: 'letOut', to: null }), [0, null]);
  assert.deepEqual(await add({ name: 'D', type: 'garage', residents: [] }), [0, '2030-12-31']);
});

test('a new rent or condominium ends the one before it, and opens it again when it is removed', async () => {
  const store = newStore();
  const { id: houseId } = await dummyHouse(store);
  const add = (from, amount, more) => store.addHouseholdItem('amounts', { houseId, kind: 'condominium', from, amount, dueDay: 8, ...more });
  const periods = async () => amountPeriods((await store.getHousehold()).amounts, houseId, 'condominium').map(({ amount, from, to }) => [amount, from, to]);
  await add('2029-01-01', 40);
  const { id } = await add('2030-03-01', 45.5);
  assert.deepEqual(await periods(), [[40, '2029-01-01', '2030-02-28'], [45.5, '2030-03-01', null]]);
  await add('2029-06-01', 42, { to: '2029-08-31' }); // in the middle, with its own end
  assert.deepEqual(await periods(), [[40, '2029-01-01', '2029-05-31'], [42, '2029-06-01', '2029-08-31'], [45.5, '2030-03-01', null]]);
  await store.removeHouseholdItem('amounts', id);
  assert.equal((await periods()).at(-1)[2], '2029-08-31');
  await refuses([
    [() => add('2029-01-01', 1), 'duplicateAmount'], [() => add('2031-01-01', 0), 'invalidAmount'], [() => add(null, 1), 'invalidDate'],
    [() => add('2031-01-01', 1, { to: '2030-01-01' }), 'invalidPeriod'], [() => add('2031-01-01', 1, { houseId: 'x' }), 'houseNotFound'],
    [() => add('2031-01-01', 1, { kind: 'x' }), 'invalidRequest'],
    ...[null, 0, 32, 1.5, '8'].map((dueDay) => [() => add('2031-01-01', 1, { dueDay }), 'invalidDueDay']),
  ]);
  assert.equal((await add('2031-01-01', 300, { kind: 'rent' })).dueDay, null);
});

test('the condominium saved with its property is corrected, or gets a new amount when it starts later', async () => {
  const store = newStore();
  const [ana, rui] = [await store.addMember({ name: 'Ana' }), await store.addMember({ name: 'Rui' })];
  const only = ({ id }) => [{ memberId: id, percent: 100 }];
  const house = await store.addHouseholdItem('houses', { name: 'Casa', type: 'house', ownership: 'owned', paysCondominium: true, residents: [ana.id],
    condominium: { amount: 40, dueDay: 8, from: '2030-01-01', to: '2030-12-31', shares: only(ana) } });
  const now = async () => {
    const { amounts, charges } = await store.getHousehold();
    return { amounts: amountPeriods(amounts, house.id, 'condominium').map(({ amount, from, to }) => [amount, from, to]), payers: charges.map(({ from, shares }) => [from, shares[0].memberId === ana.id ? 'ana' : 'rui']) };
  };
  const idOf = async (from) => (await store.getHousehold()).amounts.find((item) => item.from === from).id;
  const save = (condominium) => store.updateHouseholdItem('houses', house.id, { ...house, condominium });
  const id = await idOf('2030-01-01');

  await save({ id, amount: 41, dueDay: 9, from: '2030-01-01', to: '2030-12-31' }); // a correction, that does not say who pays
  assert.deepEqual(await now(), { amounts: [[41, '2030-01-01', '2030-12-31']], payers: [['2030-01-01', 'ana']] });
  await save({ id, amount: 45, dueDay: 8, from: '2031-01-01', to: '2031-12-31', shares: only(rui) });
  const both = { amounts: [[41, '2030-01-01', '2030-12-31'], [45, '2031-01-01', '2031-12-31']], payers: [['2030-01-01', 'ana'], ['2031-01-01', 'rui']] };
  assert.deepEqual(await now(), both);
  await save(undefined); // nothing about it was changed
  const next = { amount: 1, dueDay: 8, to: null };
  await refuses([
    [() => save({ ...next, id, from: '2031-01-01' }), 'duplicateCondominium'], [() => save({ ...next, from: '2030-01-01' }), 'duplicateCondominium'],
    [() => save({ ...next, id: 'x', from: '2032-01-01' }), 'entryNotFound'], [() => save({ ...next, id, from: '2032-01-01', dueDay: 0 }), 'invalidDueDay'],
  ]);
  assert.deepEqual(await now(), both);

  const { amounts } = await store.getHousehold();
  const on = (day) => amountNow(amounts, house.id, 'condominium', day)?.amount;
  assert.deepEqual([on('2029-01-01'), on('2030-06-01'), on('2031-06-01'), on('2035-01-01')], [41, 41, 45, 45]);
  assert.equal(amountNow(amounts, 'x', 'condominium', '2030-01-01'), null);
});

test('the condominium has a last day to pay in each month', () => {
  const amount = (from, dueDay) => ({ houseId: 'a', kind: 'condominium', amount: 5, from, to: null, dueDay });
  const amounts = [amount('2030-02-01', 31), amount('2030-04-01', 8), amount('2030-12-01', null)];
  const [slot] = billSlots(2030, { houses: [{ id: 'a', ownership: 'owned', paysCondominium: true, residents: [], from: null, to: '2030-06-30' }], contracts: [], amounts });
  assert.deepEqual(slot.due.slice(0, 7), [null, '2030-02-28', '2030-03-31', '2030-04-08', '2030-05-08', '2030-06-08', null]);
  assert.equal(slot.due[11], null); // saved before there was a last day
});

test('the rent is a bill while the house is rented, with the amount of each month', () => {
  const house = { id: 'a', type: 'house', ownership: 'rented', paysCondominium: false, from: '2030-02-10', to: '2030-11-30', residents: [] };
  const amounts = [{ houseId: 'a', kind: 'rent', amount: 500, from: '2030-02-10', to: null }, { houseId: 'a', kind: 'rent', amount: 520, from: '2030-07-01', to: null }];
  const slots = (change, list = amounts) => billSlots(2030, { houses: [{ ...house, ...change }], contracts: [], amounts: list });
  const [rent] = slots({});
  assert.deepEqual([rent.kind, rent.providers, rent.active.filter(Boolean).length], ['rent', [], 10]);
  assert.deepEqual(rent.expected, [null, 500, 500, 500, 500, 500, 520, 520, 520, 520, 520, null]);
  // Bought in July: the rent that ended still counts, and the open one does not.
  assert.deepEqual(slots({ ownership: 'owned', to: null })[0].expected.map((value) => value ?? 0), [0, 500, 500, 500, 500, 500, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(slots({ ownership: 'letOut' }, [{ ...amounts[0], kind: 'rentIncome' }]), []); // what is received is not a bill
  // A change in the middle of a month counts from the next one.
  assert.deepEqual(expectedAmounts(2030, [{ amount: 1, from: '2030-01-01', to: '2030-01-14' }, { amount: 2, from: '2030-01-15', to: null }]).slice(0, 2), [1, 2]);
});

test('the contract of TV and internet has an amount per month, and the ones that depend on what is used have none', async () => {
  const store = newStore();
  const { id: houseId } = await dummyHouse(store);
  const { contracts } = await store.getHousehold();
  const [line, water] = ['telecom', 'water'].map((kind) => contracts.find((contract) => contract.kind === kind));
  await store.updateHouseholdItem('contracts', line.id, { ...line, amount: 30 });
  assert.equal((await store.updateHouseholdItem('contracts', water.id, { ...water, amount: 30 })).amount, null);
  await refuses([[() => store.updateHouseholdItem('contracts', line.id, { ...line, amount: 0 }), 'invalidAmount']]);
  // The next contract has its own.
  await store.endContract(line.id, { to: '2030-03-31', next: { provider: 'B', amount: 25, holderId: line.holderId, from: '2030-04-01', to: null } });
  const expected = async (kind) => billSlots(2030, await store.getHousehold()).find((slot) => slot.key === `${kind}-${houseId}`).expected;
  assert.deepEqual(await expected('telecom'), [30, 30, 30, ...Array(9).fill(25)]);
  assert.deepEqual(await expected('water'), Array(12).fill(null));
});

test('a garage or a house rented to others needs no contracts, and is not the main one', () => {
  const homes = [{ id: 'g', type: 'garage', ownership: 'owned' }, { id: 'l', type: 'house', ownership: 'letOut' }, { id: 'h', type: 'house', ownership: 'owned' }];
  const contracts = [{ houseId: 'h', kind: 'telecom', from: '2029-01-01', to: null }];
  const none = { water: [], electricity: [], gas: [] };
  assert.deepEqual(missingSetup({ members: [{}], houses: homes, contracts, cars: [{}], tariffs: none }, '2030-01-01'), []);
  assert.ok(servicesWithout(2030, { houses: homes, contracts }).every(({ house }) => house.id === 'h'));
  const of = (list) => houseOf({ month: 0 }, list, 2030);
  assert.deepEqual([of(homes), of(homes.slice(0, 1)), of([])], ['h', 'g', null]);
});

test('tariffs of an earlier version get the company of the contract when they started', async () => {
  const storage = createMemoryStorage();
  const contract = (kind, provider, from, to = null) => ({ id: provider, houseId: 'a', kind, provider, from, to });
  await storage.write('household/contracts', { schemaVersion: 99, contracts: [contract('energy', 'A', '2029-01-01', '2029-12-31'), contract('electricity', 'B', '2030-01-01')] });
  await storage.write('tariffs/electricity', { schemaVersion: 1, supply: 'electricity', tariffs: ['2028-05-01', '2029-05-01', '2030-05-01'].map((from) => ({ id: from, houseId: 'a', from, values: {} })) });
  await migrate(storage);
  assert.deepEqual((await storage.read('tariffs/electricity')).tariffs.map(({ provider }) => provider), [null, 'A', 'B']);
  assert.equal(await migrate(storage), null);
});

test('after a sale there are no bills, and the next home gets the purchases', () => {
  const home = { type: 'house', ownership: 'owned', paysCondominium: true, from: null, to: null };
  const houses = [{ ...home, id: 'a', to: '2030-04-10' }, { ...home, id: 'b', from: '2030-04-01' }];
  const contracts = [{ houseId: 'a', kind: 'water', provider: 'A', from: '2020-01-01', to: null }];
  const amounts = [{ houseId: 'a', kind: 'condominium', amount: 5, from: '2020-01-01', to: null }];
  const active = (year) => billSlots(year, { houses: houses.slice(0, 1), contracts, amounts }).map((slot) => [slot.kind, slot.active.filter(Boolean).length]);
  assert.deepEqual([active(2030), active(2031)], [[['water', 4], ['condominium', 4]], []]);
  assert.deepEqual([[2, 2030], [4, 2030], [0, 2031]].map(([month, year]) => houseOf({ month }, houses, year)), ['a', 'b', 'b']);
  assert.equal(houseOf({ month: 4, houseId: 'a' }, houses, 2030), 'a');
});

test('the rent received is a revenue in its months, until the house is sold', () => {
  const houses = [{ id: 'a', ownership: 'letOut', from: null, to: '2030-10-31' }, { id: 'b', ownership: 'owned', from: null, to: null }];
  const amounts = [{ houseId: 'a', kind: 'rentIncome', amount: 80, from: '2030-02-01', to: null }, { houseId: 'a', kind: 'rentIncome', amount: 85, from: '2030-09-01', to: null },
    { houseId: 'b', kind: 'condominium', amount: 10, from: '2030-01-01', to: null }];
  const lines = rentIncomeLines(2030, { houses, amounts });
  assert.deepEqual(lines.map(({ id, values }) => [id, values]), [['rent-a', [null, 80, 80, 80, 80, 80, 80, 80, 85, 85, null, null]]]);
  assert.deepEqual(rentIncomeLines(2031, { houses, amounts }), []);
  assert.deepEqual(rentIncomeLines(2030, { houses }), []);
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
  assert.deepEqual(check({}), ['members', 'houses', 'cars', 'tariffs']);
  assert.deepEqual(check({ members: [{}], tariffs: { ...none, water: [{ houseId: null }] }, noCar: true }), ['houses']);
  assert.deepEqual(check({ noCar: true }), ['members', 'houses', 'cars', 'tariffs']); // the answer needs a member

  const house = { id: 'a', from: null, to: null };
  const contract = { houseId: 'a', kind: 'water', from: '2029-01-01', to: null };
  const ready = { members: [{}], houses: [house], contracts: [contract], cars: [{}], tariffs: { ...none, water: [{ houseId: 'a', from: '2029-01-01' }] } };
  assert.deepEqual(check(ready), []);
  assert.deepEqual(check({ ...ready, tariffs: none }), ['tariffs']);
  // Prices are of a company, so those of the one before do not count for the next. An old one may not say whose it is.
  const priced = (...providers) => check({ ...ready, contracts: [{ ...contract, provider: 'B' }], tariffs: { ...none, water: providers.map((provider) => ({ houseId: 'a', from: '2029-01-01', provider })) } });
  assert.deepEqual([priced('A'), priced('A', 'b '), priced(null)], [['tariffs'], [], []]);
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

const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64')}`;

test('a member, a property and a vehicle can have a picture, kept apart from what they are', async () => {
  const storage = createMemoryStorage();
  const store = createStore(storage);
  const [house, car] = [await dummyHouse(store), await dummyCar(store)];
  const [ana] = await store.getMembers();
  const household = JSON.stringify(await store.getHousehold());
  assert.deepEqual(await store.getPictures(), { members: {}, houses: {}, cars: {} });
  for (const [list, id] of [['members', ana.id], ['houses', house.id], ['cars', car.id]]) await store.savePicture(list, id, JPEG);
  const first = (await store.getPictures()).members[ana.id];
  assert.deepEqual([...(await store.getPicture('members', ana.id, first)).bytes], [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  await store.savePicture('members', ana.id, JPEG); // takes the place of the one before
  assert.notEqual((await store.getPictures()).members[ana.id], first);
  assert.equal((await storage.keys('images/members/')).length, 1);
  await store.removePicture('houses', house.id);
  assert.deepEqual((await store.getPictures()).houses, {});
  assert.equal(JSON.stringify(await store.getHousehold()), household);
  await refuses([
    [() => store.savePicture('members', 'x', JPEG), 'entryNotFound'], [() => store.savePicture('other', ana.id, JPEG), 'entryNotFound'],
    [() => store.savePicture('members', ana.id, 'data:image/svg+xml;base64,PHN2Zz4='), 'invalidPicture'],
    [() => store.savePicture('members', ana.id, `data:image/png;base64,${Buffer.from('<svg>').toString('base64')}`), 'invalidPicture'],
    [() => store.savePicture('members', ana.id, null), 'invalidPicture'], [() => store.getPicture('members', ana.id, first), 'notFound'],
  ]);
  await store.removeHouseholdItem('cars', car.id); // without costs, so it can be deleted, with its picture
  assert.deepEqual(await storage.keys('images/vehicles/'), []);
});

test('a vehicle that left the family no longer counts in the months after', () => {
  const [sold, used] = [{ endedOn: '2030-04-10' }, { endedOn: null }];
  assert.deepEqual([monthsInUse([sold], 2029, 12), monthsInUse([sold], 2030, 9), monthsInUse([sold], 2030, 2), monthsInUse([sold], 2031, 5)], [12, 4, 2, 0]);
  assert.deepEqual([monthsInUse([sold, used], 2031, 5), monthsInUse([], 2031, 5)], [5, 5]);
});

test('a rent is paid only to a landlord, and a property let to others can have a home loan and a rent received', () => {
  assert.deepEqual(amountKindsOf({ ownership: 'rented' }), ['rent']);
  assert.deepEqual(amountKindsOf({ ownership: 'owned', paysCondominium: true }), ['mortgage', 'condominium']);
  assert.deepEqual(amountKindsOf({ ownership: 'letOut' }), ['mortgage', 'rentIncome']);
});

test('electricity and gas of the same company become one contract, and of different companies stay apart', async () => {
  const store = newStore();
  const { id: houseId, residents: [holderId] } = await dummyHouse(store);
  const [joint] = (await store.getHousehold()).contracts.filter(({ kind }) => kind === 'energy');
  await store.removeHouseholdItem('contracts', joint.id);
  const contract = { houseId, kind: 'electricity', provider: 'Luz A', holderId, from: '2030-01-01', to: null, shares: [{ memberId: holderId, percent: 100 }] };
  const energy = async () => (await store.getHousehold()).contracts.filter(({ kind }) => ['energy', 'electricity', 'gas'].includes(kind))
    .map(({ kind, provider, from, to }) => [kind, provider, from, to]).sort();
  const slots = async () => billSlots(2030, await store.getHousehold()).map(({ kind }) => kind).filter((kind) => ['energy', 'electricity', 'gas'].includes(kind));

  await store.addHouseholdItem('contracts', contract);
  const gas = await store.addHouseholdItem('contracts', { ...contract, kind: 'gas', provider: 'Gás B' });
  assert.deepEqual(await slots(), ['electricity', 'gas']);

  // The gas goes to the company of the electricity, from the same day.
  const changed = await store.updateHouseholdItem('contracts', gas.id, { ...contract, kind: 'gas', provider: ' luz a ' });
  assert.equal(changed.kind, 'energy');
  assert.deepEqual([(await energy()).length, await slots()], [1, ['energy']]);
  const charges = (await store.getHousehold()).charges.filter(({ placeId }) => placeId === houseId);
  assert.deepEqual(charges.filter(({ kind }) => ['energy', 'electricity', 'gas'].includes(kind)).map(({ kind, from }) => [kind, from]), [['energy', '2030-01-01']]);

  // When one started before, it keeps the time until the other.
  await store.removeHouseholdItem('contracts', changed.id);
  await store.addHouseholdItem('contracts', contract);
  await store.updateBill(2030, 'electricity', houseId, 1, { amount: 10, paid: true });
  await refuses([[() => store.addHouseholdItem('contracts', { ...contract, kind: 'gas', from: '2030-02-10' }), 'separateBills']]);
  assert.equal((await energy()).length, 1); // nothing was saved
  await store.addHouseholdItem('contracts', { ...contract, kind: 'gas', from: '2030-03-01' });
  assert.deepEqual(await energy(), [['electricity', 'Luz A', '2030-01-01', '2030-02-28'], ['energy', 'Luz A', '2030-03-01', null]]);
  assert.deepEqual(await slots(), ['energy', 'electricity']);
});

test('a home loan can be repaid in part or paid off, and then the house is paid', async () => {
  const store = newStore();
  const house = await dummyHouse(store);
  const houseId = house.id;
  await store.addHouseholdItem('amounts', { houseId, kind: 'mortgage', amount: 300, from: '2029-01-01' });
  const slot = async (year) => billSlots(year, await store.getHousehold()).find(({ kind }) => kind === 'mortgage');
  const now = async () => loanOf((await store.getHousehold()).loans, houseId);
  assert.deepEqual(await now(), { entries: [], debt: null, paidOff: false, paidOn: null });

  await store.addHouseholdItem('loans', { houseId, date: '2030-01-10', debt: 1000 });
  const add = (values) => () => store.addHouseholdItem('loans', { houseId, date: '2030-04-05', debt: 0, ...values });
  await refuses([
    [add({ debt: undefined }), 'invalidDebt'], [add({ debt: -1 }), 'invalidDebt'], [add({ repaid: 1001 }), 'repaidTooMuch'],
    [add({ date: null }), 'repaymentDate'], [add({ date: '2030-01-10' }), 'duplicateRepayment'], [add({ houseId: 'x' }), 'houseNotFound'],
  ]);
  await add({ date: '2030-02-05', repaid: 400, debt: 600 })();
  assert.deepEqual([(await now()).debt, (await slot(2030)).active.filter(Boolean).length], [600, 12]);

  const last = await add({ repaid: 600 })();
  assert.deepEqual([(await now()).paidOff, (await now()).paidOn], [true, '2030-04-05']);
  assert.deepEqual((await slot(2030)).expected, [300, 300, 300, 300, ...Array(8).fill(null)]);
  assert.equal(await slot(2031), undefined); // nothing more to pay
  await store.removeHouseholdItem('loans', last.id);
  assert.equal((await slot(2031)).active.every(Boolean), true);
});

test('a loan that was paid before does not need a day, and the price of a house is kept', async () => {
  const store = newStore();
  const house = await dummyHouse(store);
  assert.equal(house.purchasePrice, null);
  const change = (values) => store.updateHouseholdItem('houses', house.id, { ...house, ...values });
  assert.equal((await change({ purchasePrice: 1234.567 })).purchasePrice, 1234.57);
  await refuses([[() => change({ purchasePrice: -1 }), 'invalidPropertyValue']]);
  assert.equal((await change({ purchasePrice: 1000, ownership: 'rented' })).purchasePrice, null); // it is of a landlord
  await refuses([[() => store.addHouseholdItem('loans', { houseId: house.id, date: null, debt: 0 }), 'invalidRequest']]);
  await change({ ownership: 'owned' });
  await refuses([[() => store.addHouseholdItem('loans', { houseId: house.id, date: null, debt: 5 }), 'repaymentDate']]);
  await store.addHouseholdItem('loans', { houseId: house.id, date: null, debt: 0 });
  assert.equal(loanOf((await store.getHousehold()).loans, house.id).paidOff, true);
});

test('a relation between members is kept on both sides', async () => {
  const store = createStore(createMemoryStorage());
  const add = (name, others = {}) => store.addMember({ name, ...others });
  const [ana, rui] = [await add('Ana'), await add('Rui')];
  const seen = async (id) => { const { civilStatus, relatives } = (await store.getMembers()).find((member) => member.id === id); return [civilStatus, relatives]; };
  const eva = await add('Eva', { civilStatus: 'single', relatives: [{ memberId: ana.id, relation: 'parent' }, { memberId: rui.id, relation: 'uncle' }] });
  assert.deepEqual([await seen(ana.id), await seen(rui.id)], [[null, [{ memberId: eva.id, relation: 'child' }]], [null, [{ memberId: eva.id, relation: 'nephew' }]]]);

  await store.updateMember(ana.id, { name: 'Ana', relatives: [{ memberId: eva.id, relation: 'child' }, { memberId: rui.id, relation: 'partner' }] });
  assert.deepEqual([(await seen(ana.id))[0], await seen(rui.id)], ['civilUnion', ['civilUnion', [{ memberId: eva.id, relation: 'nephew' }, { memberId: ana.id, relation: 'partner' }]]]);
  await store.updateMember(rui.id, { name: 'Rui' }); // what is not sent stays
  assert.equal((await seen(rui.id))[1].length, 2);

  const refused = async (input, code) => assert.rejects(store.updateMember(eva.id, { name: 'Eva', ...input }), { code });
  await refused({ relatives: [{ memberId: rui.id, relation: 'spouse' }] }, 'alreadyCouple');
  await refused({ relatives: [{ memberId: rui.id, relation: 'spouse' }, { memberId: ana.id, relation: 'spouse' }] }, 'oneCouple');
  for (const relatives of [[{ memberId: eva.id, relation: 'sibling' }], [{ memberId: 'x', relation: 'sibling' }], [{ memberId: ana.id, relation: 'x' }], 'x']) await refused({ relatives }, 'invalidRequest');
  await refused({ civilStatus: 'x' }, 'invalidRequest');
  assert.equal((await seen(eva.id))[0], 'single');

  await store.updateMember(ana.id, { name: 'Ana', civilStatus: 'divorced', relatives: [{ memberId: eva.id, relation: 'child' }] });
  assert.deepEqual(await seen(rui.id), ['divorced', [{ memberId: eva.id, relation: 'nephew' }]]);
  await store.removeMember(eva.id);
  assert.deepEqual([(await seen(ana.id))[1], (await seen(rui.id))[1]], [[], []]);
});
