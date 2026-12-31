// Contracts of properties and members, who pays each bill, and how much each one paid.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHARGE_KINDS, FOOD, chargesAfter, contributions, divide, foodPeriods, isCharged, monthlyCharges, chargePeriods } from '../public/js/charges.js';
import { billSlots, phoneLines } from '../public/js/household.js';
import { migrate } from '../server/migrate.js';
import { createStore } from '../server/store.js';
import { createMemoryStorage, dummyCar, dummyHouse } from './helpers/dummy.js';

const refuses = async (cases) => {
  for (const [action, code] of cases) await assert.rejects(action(), (error) => error.message === code, code);
};
const only = (memberId) => [{ memberId, percent: 100 }];

/** A store with two members and a house with energy, water and telecom. */
async function family() {
  const store = createStore(createMemoryStorage());
  const [ana, rui] = [await store.addMember({ name: 'Ana' }), await store.addMember({ name: 'Rui' })];
  const house = await dummyHouse(store);
  const contractOf = async (kind) => (await store.getHousehold()).contracts.find((contract) => contract.kind === kind);
  return { store, ana: ana.id, rui: rui.id, house, contractOf };
}

test('what can be paid is in the order of what the family has: food, properties, vehicles and phones', () => {
  assert.deepEqual(CHARGE_KINDS, ['food', 'energy', 'electricity', 'gas', 'water', 'telecom', 'rent', 'mortgage', 'condominium', 'refuels', 'maintenance', 'mobile', 'phoneinsurance']);
});

test('an amount is divided to the cent', () => {
  const shares = [{ memberId: 'a', percent: 33.33 }, { memberId: 'b', percent: 33.33 }, { memberId: 'c', percent: 33.34 }];
  assert.deepEqual(divide(10, shares).map(({ amount }) => amount), [3.33, 3.33, 3.34]);
  assert.deepEqual(divide(0.01, shares).reduce((total, { amount }) => total + amount, 0), 0.01);
});

test('each month counts for who pays on its first day', () => {
  const target = { kind: 'water', placeId: 'h' };
  const charges = [{ id: '2', ...target, from: '2030-06-15', shares: only('b') }, { id: '1', ...target, from: '2030-03-10', shares: only('a') }, { id: 'x', kind: 'gas', placeId: 'h', from: '2030-01-01', shares: only('c') }];
  const periods = chargePeriods(charges, target);
  assert.deepEqual(periods.map(({ id, to }) => [id, to]), [['1', '2030-06-14'], ['2', null]]);
  assert.deepEqual(monthlyCharges(2030, periods).map((charge) => charge?.id ?? '-').join(''), '--1111222222');
});

test('bills and vehicles count for who pays them, and what has nobody is kept apart', () => {
  const months = (amount) => ({ months: Array.from({ length: 12 }, () => ({ amount, paid: false })) });
  const charges = [
    { id: 'w', kind: 'water', placeId: 'h-1', from: '2030-01-01', shares: [{ memberId: 'a', percent: 70 }, { memberId: 'b', percent: 30 }] },
    { id: 'v', kind: 'maintenance', placeId: 'car', from: '2030-07-01', shares: only('b') },
  ];
  const result = contributions(2030, {
    bills: { 'water-h-1': months(10), 'rent-h-1': months(1) }, charges, cars: [{ id: 'car', ownerId: 'a' }],
    entries: [{ carId: 'car', month: '2030-06', amount: 50 }, { carId: 'car', month: '2030-07', amount: 20 }, { carId: 'car', month: '2031-01', amount: 99 }, { carId: 'other', month: '2030-01', amount: 99 }],
  });
  assert.deepEqual(result, { members: { a: 134, b: 56 }, unassigned: 12, total: 202, charges: { w: { a: 84, b: 36 }, v: { b: 20 } }, missing: { 'rent-h-1': 12 } });
});

test('a cost of a vehicle is of who was in charge on its day', () => {
  const charges = [{ id: 'v', kind: 'maintenance', placeId: 'car', from: '2030-06-15', shares: only('b') }];
  const entry = (date, amount) => ({ carId: 'car', month: '2030-06', date, amount });
  const entries = [entry('2030-06-14', 10), entry('2030-06-15', 5), entry('2030-06-30', 1)];
  assert.deepEqual(contributions(2030, { bills: {}, charges, cars: [{ id: 'car', ownerId: 'a' }], entries }).members, { a: 10, b: 6 });
  // Without an owner, what came before in the month is of the first one in charge.
  assert.deepEqual(contributions(2030, { bills: {}, charges, cars: [{ id: 'car', ownerId: null }], entries }).members, { b: 16 });
  // The refuels are apart, and a cost can say that someone else paid it.
  const others = [{ ...entry('2030-06-20', 7), fuel: 'petrol' }, { ...entry('2030-06-20', 2), payerId: 'c' }];
  assert.deepEqual(contributions(2030, { bills: {}, charges, cars: [{ id: 'car', ownerId: 'a' }], entries: others }), { members: { a: 7, c: 2 }, unassigned: 0, total: 9, charges: {}, missing: {} });
});

test('a phone belongs to a member, and can be related to a contract of the same company', async () => {
  const { store, ana, rui, house, contractOf } = await family();
  const line = await contractOf('telecom');
  const phone = { kind: 'mobile', provider: line.provider, holderId: ana, from: '2030-01-01', to: null };
  const first = await store.addHouseholdItem('contracts', { ...phone, memberId: ana, linkedTo: line.id });
  assert.equal(first.houseId, null);
  await store.addHouseholdItem('contracts', { ...phone, memberId: rui }); // the same company, for someone else
  await store.addHouseholdItem('contracts', { ...phone, memberId: ana, kind: 'phoneinsurance', linkedTo: line.id });
  await refuses([
    [() => store.addHouseholdItem('contracts', { ...phone, memberId: ana }), 'duplicatePhone'],
    [() => store.addHouseholdItem('contracts', { ...phone, houseId: house.id }), 'memberNotFound'],
    [() => store.addHouseholdItem('contracts', { ...phone, memberId: rui, from: '2029-01-01', to: '2029-02-01', provider: 'Outra', linkedTo: line.id }), 'invalidLink'],
    [() => store.updateBill(2030, 'water', ana, 0, { amount: 1 }), 'houseNotFound'],
  ]);
  await store.updateBill(2030, 'mobile', rui, 0, { amount: 12 });
  const [household, members, data] = [await store.getHousehold(), await store.getMembers(), await store.getExpenses(2030)];
  const slots = billSlots(2030, { ...household, members }, data).filter(({ member }) => member);
  assert.deepEqual(slots.map(({ key, house: place }) => [key, place]), [[`mobile-${ana}`, null], [`phoneinsurance-${ana}`, null], [`mobile-${rui}`, null]]);
  // The other company is no longer related.
  await store.updateHouseholdItem('contracts', line.id, { ...line, provider: 'Outra' });
  assert.ok((await store.getHousehold()).contracts.every(({ linkedTo }) => linkedTo === null));
});

test('a member can have several phones, each with its bills, its payer and its name', async () => {
  const { store, ana, rui } = await family();
  const phone = { memberId: ana, kind: 'mobile', provider: 'A', holderId: ana, from: '2030-01-01' };
  const first = await store.addHouseholdItem('contracts', { ...phone, shares: only(ana) });
  const work = await store.addHouseholdItem('contracts', { ...phone, phone: 'Trabalho', shares: only(rui) });
  assert.equal(first.lineId, null);
  assert.ok(work.lineId);
  await store.updateBill(2030, 'mobile', ana, 0, { amount: 10 });
  await store.updateBill(2030, 'mobile', work.lineId, 0, { amount: 7, paid: true });
  await refuses([
    [() => store.addHouseholdItem('contracts', { ...phone, phone: 'trabalho' }), 'duplicatePhone'],
    [() => store.updateHouseholdItem('contracts', first.id, { ...first, phone: 'Trabalho' }), 'duplicatePhone'],
    [() => store.updateBill(2030, 'mobile', 'x', 0, { amount: 1 }), 'houseNotFound'],
    [() => store.removeHouseholdItem('contracts', work.id), 'contractInUse'],
  ]);
  assert.deepEqual((await store.getContributions())[0].members, { [ana]: 10, [rui]: 7 });
  // Another company for the same phone, which keeps its bills. A new name is for all its contracts.
  const { next } = await store.endContract(work.id, { to: '2030-01-31', next: { provider: 'B', holderId: ana, from: '2030-02-01', to: null, shares: only(rui) } });
  assert.equal(next.lineId, work.lineId);
  await store.updateHouseholdItem('contracts', next.id, { ...next, phone: 'Empresa' });
  const [{ contracts }, members] = [await store.getHousehold(), await store.getMembers()];
  assert.deepEqual(contracts.filter(({ memberId }) => memberId).map((contract) => contract.phone), ['', 'Empresa', 'Empresa']);
  const slots = billSlots(2030, { houses: [], contracts, members });
  assert.deepEqual(slots.map(({ placeId, phone: name, providers }) => [placeId, name, providers.join()]), [[ana, '', 'A'], [work.lineId, 'Empresa', 'A,B']]);
});

test('an insurance is of the phone with the same name, and follows a new name', async () => {
  const { store, ana, rui } = await family();
  const add = (values) => store.addHouseholdItem('contracts', { memberId: ana, kind: 'mobile', provider: 'A', holderId: ana, from: '2030-01-01', shares: only(ana), ...values });
  const insured = async (day = '2030-06-01') => phoneLines((await store.getHousehold()).contracts, ana, day).phones.map(({ phone, active, insurance }) => [phone, active, insurance?.active ? insurance.contract.provider : null]);
  await add({});
  await add({ memberId: rui, kind: 'phoneinsurance', provider: 'De outro' });
  assert.deepEqual(await insured(), [['', true, null]]);
  const insurance = await add({ kind: 'phoneinsurance', provider: 'Seguro', phone: 'Trabalho', to: '2030-08-31' });
  assert.deepEqual(await insured(), [['', true, 'Seguro']]); // the only phone, so the name does not matter
  assert.deepEqual(await insured('2030-09-01'), [['', true, null]]);
  assert.deepEqual(await insured('2029-12-31'), [['', false, null]]);
  const work = await add({ phone: 'trabalho' });
  assert.deepEqual(await insured(), [['', true, null], ['trabalho', true, 'Seguro']]);
  await store.updateHouseholdItem('contracts', work.id, { ...work, phone: 'Trabalho' });
  await store.updateHouseholdItem('contracts', work.id, { ...work, phone: 'Empresa' });
  assert.deepEqual(await insured(), [['', true, null], ['Empresa', true, 'Seguro']]);
  assert.equal((await store.getHousehold()).contracts.find(({ id }) => id === insurance.id).phone, 'Empresa');
});

test('a new phone can come with its insurance, and says what is paid every month', async () => {
  const { store, ana } = await family();
  const phone = { memberId: ana, kind: 'mobile', phone: 'Pessoal', provider: 'A', amount: 12.5, holderId: ana, from: '2030-02-10', shares: only(ana) };
  await refuses([
    [() => store.addHouseholdItem('contracts', { ...phone, amount: 0 }), 'invalidAmount'],
    [() => store.addHouseholdItem('contracts', { ...phone, insurance: { provider: ' ' } }), 'invalidContract'],
    [() => store.addHouseholdItem('contracts', { ...phone, insurance: 'x' }), 'invalidRequest'],
  ]);
  const own = async () => (await store.getHousehold()).contracts.filter(({ memberId }) => memberId);
  assert.equal((await own()).length, 0); // nothing is saved when a part is wrong
  const { id } = await store.addHouseholdItem('contracts', { ...phone, insurance: { provider: 'Seguro', amount: 3 } });
  assert.deepEqual((await own()).map(({ kind, phone: name, amount, from }) => [kind, name, amount, from]), [['mobile', 'Pessoal', 12.5, '2030-02-10'], ['phoneinsurance', 'Pessoal', 3, '2030-02-10']]);
  assert.equal((await store.getHousehold()).charges.length, 2);
  // The next contract has its own amount, and each month has the one that is valid on its first day.
  await store.endContract(id, { to: '2030-05-31', next: { provider: 'B', amount: 9, holderId: ana, from: '2030-06-01', to: null } });
  const { contracts } = await store.getHousehold();
  const [mobile] = billSlots(2030, { houses: [], contracts, members: await store.getMembers() });
  assert.deepEqual(mobile.expected.slice(0, 7), [null, 12.5, 12.5, 12.5, 12.5, 9, 9]);
  assert.deepEqual(phoneLines(contracts, ana, '2030-07-01').others, []);
});

test('food is paid by taxpayer A, unless another member is chosen', async () => {
  const { store, ana, rui } = await family();
  const entry = { month: 0, amount: 10 };
  assert.equal((await store.addFood(2030, entry)).payerId, ana); // without taxpayers it is the first member
  await store.updateMember(rui, { name: 'Rui', taxRole: 'taxpayerA' });
  const second = await store.addFood(2030, entry);
  assert.equal(second.payerId, rui);
  assert.equal((await store.updateFood(2030, second.id, { ...entry, payerId: ana })).payerId, ana);
  await store.addFood(2030, { ...entry, payerId: null });
  await refuses([[() => store.addFood(2030, { ...entry, payerId: 'x' }), 'memberNotFound']]);
  const [{ members, unassigned, missing }] = await store.getContributions();
  assert.deepEqual([members, unassigned, missing], [{ [ana]: 20 }, 10, { 'food-family': 10 }]);
});

test('the food is a charge of who usually pays, until it is divided', async () => {
  const { store, ana, rui } = await family();
  const members = await store.getMembers();
  assert.deepEqual(foodPeriods([], []), []); // it comes with the first member
  assert.deepEqual(foodPeriods([], members).map(({ from, to, shares }) => [from, to, shares]), [[null, null, only(ana)]]);
  const shares = [{ memberId: ana, percent: 60 }, { memberId: rui, percent: 40 }];
  await refuses([[() => store.addHouseholdItem('charges', { ...FOOD, placeId: 'x', from: '2030-03-01', shares }), 'entryNotFound']]);
  await store.addHouseholdItem('charges', { ...FOOD, from: '2030-03-01', shares });
  assert.equal(foodPeriods((await store.getHousehold()).charges, members)[0].to, '2030-02-28');
  assert.equal((await store.addFood(2030, { month: 1, amount: 10 })).payerId, ana);
  assert.equal((await store.addFood(2030, { month: 2, amount: 100 })).payerId, null); // as the charge says
  await store.addFood(2030, { month: 2, amount: 5, payerId: rui });
  const [{ members: paid, unassigned }] = await store.getContributions();
  assert.deepEqual([paid, unassigned], [{ [ana]: 70, [rui]: 45 }, 0]);
});

test('the food comes with a member, and the fuel and the maintenance with a vehicle', () => {
  const car = { id: 'c', kind: 'car', endedOn: null, fuels: ['petrol'], electrification: 'none' };
  const bicycle = { ...car, kind: 'bicycle', fuels: [], electrification: 'none' };
  const kinds = (members, cars, year = 2030) => ['food', 'refuels', 'maintenance'].filter((kind) => isCharged(kind, year, { members, cars }));
  assert.deepEqual(kinds([], []), []);
  assert.deepEqual(kinds([{ id: 'a' }], []), ['food']);
  assert.deepEqual(kinds([], [car]), ['refuels', 'maintenance']);
  assert.deepEqual(kinds([], [bicycle]), ['maintenance']);
  assert.deepEqual(kinds([], [{ ...car, endedOn: '2029-05-01' }]), []);
});

test('a phone and its insurance are part of the contract of the house they are related to', async () => {
  const { store, ana, rui, house, contractOf } = await family();
  const line = await contractOf('telecom');
  const phone = { kind: 'mobile', provider: line.provider, amount: 10, from: '2030-01-01', to: null };
  await store.addHouseholdItem('contracts', { ...phone, memberId: ana, holderId: ana, linkedTo: line.id, shares: only(ana), insurance: { provider: 'Seguros Exemplo', amount: 3 } });
  await store.addHouseholdItem('contracts', { ...phone, memberId: rui, holderId: rui, linkedTo: null, shares: only(rui) });
  const slots = billSlots(2030, { ...await store.getHousehold(), members: await store.getMembers() });
  assert.deepEqual(slots.filter(({ member }) => member).map(({ kind, member, partOf }) => [kind, member.id, partOf]),
    [['mobile', ana, `telecom-${house.id}`], ['phoneinsurance', ana, `telecom-${house.id}`], ['mobile', rui, null]]);
});

test('who pays can change, be divided, and must add up to 100', async () => {
  const { store, ana, rui, house } = await family();
  const charge = { kind: 'condominium', placeId: house.id, from: '2030-01-01' };
  const add = (change) => () => store.addHouseholdItem('charges', { ...charge, ...change });
  await add({ shares: only(ana) })();
  await add({ from: '2030-07-01', shares: [{ memberId: ana, percent: 60 }, { memberId: rui, percent: 40 }] })();
  await refuses([
    [add({ shares: only(rui) }), 'duplicateCharge'],
    [add({ from: null, shares: only(rui) }), 'invalidDate'],
    [add({ from: '2031-01-01', shares: [{ memberId: ana, percent: 60 }] }), 'invalidShares'],
    [add({ from: '2031-01-01', shares: [{ memberId: ana, percent: 50 }, { memberId: ana, percent: 50 }] }), 'invalidShares'],
    [add({ from: '2031-01-01', shares: [] }), 'invalidShares'],
    [add({ from: '2031-01-01', shares: only('x') }), 'memberNotFound'],
    [add({ kind: 'refuels', shares: only(ana) }), 'entryNotFound'],
    [add({ kind: 'rentIncome', shares: only(ana) }), 'invalidRequest'],
  ]);
  for (let month = 0; month < 12; month += 1) await store.updateBill(2030, 'condominium', house.id, month, { amount: 10 });
  assert.deepEqual((await store.getContributions())[0].members, { [ana]: 96, [rui]: 24 });
});

test('a contract only ends when its bills are paid, and the next one can have someone else paying', async () => {
  const { store, ana, rui, house, contractOf } = await family();
  const water = await contractOf('water');
  await store.addHouseholdItem('charges', { kind: 'water', placeId: house.id, from: '2030-01-01', shares: only(ana) });
  for (const month of [0, 1, 6]) await store.updateBill(2030, 'water', house.id, month, { amount: 10 });
  await store.updateBill(2030, 'water', house.id, 0, { paid: true });
  const pending = await store.getPendingBills(water.id);
  assert.deepEqual(pending.unpaid, [{ year: 2030, month: 1, amount: 10 }, { year: 2030, month: 6, amount: 10 }]);
  assert.equal(pending.empty.length, 9);
  const next = { provider: 'Nova', holderId: rui, from: '2030-06-01', to: null, shares: only(rui) };
  await refuses([
    [() => store.endContract(water.id, {}), 'endDateMissing'],
    [() => store.endContract(water.id, { to: '2030-05-31', next }), 'unpaidBills'],
    [() => store.updateHouseholdItem('contracts', water.id, { ...water, to: '2030-05-31' }), 'unpaidBills'],
  ]);
  await store.updateBill(2030, 'water', house.id, 1, { paid: true }); // July is after the end, so it does not matter
  await refuses([
    [() => store.endContract(water.id, { to: '2030-05-31', next: { ...next, from: '2030-05-31' } }), 'duplicateContract'],
    [() => store.endContract(water.id, { to: '2030-05-31', next: { ...next, shares: [] } }), 'invalidShares'],
  ]);
  assert.equal((await contractOf('water')).to, null); // nothing is saved when something is wrong
  const result = await store.endContract(water.id, { to: '2030-05-31', next });
  assert.deepEqual([result.ended.to, result.next.provider, result.next.houseId, result.next.kind], ['2030-05-31', 'Nova', house.id, 'water']);
  const { charges } = await store.getHousehold();
  assert.deepEqual(chargePeriods(charges, { kind: 'water', placeId: house.id }).map(({ from, to, shares }) => [from, to, shares[0].memberId]), [['2030-01-01', '2030-05-31', ana], ['2030-06-01', null, rui]]);
  assert.deepEqual((await store.getContributions())[0].members, { [ana]: 20, [rui]: 10 });
  await refuses([[() => store.endContract(water.id, { to: '2030-12-31' }), 'invalidEnd']]);
});

test('the same person going on paying does not repeat the charge, and it leaves with the contract', async () => {
  const { store, ana } = await family();
  const phone = { memberId: ana, kind: 'mobile', provider: 'A', holderId: ana, shares: only(ana) };
  const first = await store.addHouseholdItem('contracts', { ...phone, from: '2030-01-01', to: '2030-05-31' });
  const second = await store.addHouseholdItem('contracts', { ...phone, provider: 'B', from: '2030-06-01' });
  const count = async () => (await store.getHousehold()).charges.length;
  assert.equal(await count(), 1);
  await store.removeHouseholdItem('contracts', second.id);
  assert.equal(await count(), 1);
  await store.removeHouseholdItem('contracts', first.id);
  assert.equal(await count(), 0);
});

test('who has a contract or pays a bill is not removed', async () => {
  const { store, rui, house, contractOf } = await family();
  await store.updateHouseholdItem('houses', house.id, { ...house, residents: house.residents.filter((id) => id !== rui) });
  const charge = await store.addHouseholdItem('charges', { kind: 'water', placeId: house.id, from: '2030-01-01', shares: only(rui) });
  await refuses([[() => store.removeMember(rui), 'memberHasCharges']]);
  await store.removeHouseholdItem('charges', charge.id);
  const water = await contractOf('water');
  await store.updateHouseholdItem('contracts', water.id, { ...water, holderId: rui });
  await refuses([[() => store.removeMember(rui), 'memberHasCharges']]);
});

test('who leaves the family stays in the history, after what they pay is given to someone else', async () => {
  const { store, ana, rui, house } = await family();
  const member = async (id) => (await store.getMembers()).find((item) => item.id === id);
  const leave = async (change) => store.updateMember(rui, { ...await member(rui), endedOn: '2030-06-15', endReason: 'movedOut', ...change });
  await store.updateMember(rui, { ...await member(rui), taxRole: 'taxpayerA' });
  const charge = await store.addHouseholdItem('charges', { kind: 'water', placeId: house.id, from: '2030-01-01', shares: only(rui) });
  const phone = await store.addHouseholdItem('contracts', { memberId: rui, kind: 'mobile', provider: 'A', holderId: rui, from: '2030-01-01', shares: only(ana) });
  const car = await dummyCar(store, { ownerId: rui });
  const names = async (day) => chargesAfter(rui, day, await store.getHousehold()).map(({ kind }) => kind);
  assert.deepEqual(await names('2030-06-15'), ['water', 'refuels', 'maintenance', 'mobile']);
  await refuses([
    [() => leave({ endedOn: null }), 'memberEndIncomplete'], [() => leave({ endReason: null }), 'memberEndIncomplete'], [() => leave({ endReason: 'x' }), 'invalidRequest'],
    [() => leave(), 'memberStillInCharge'],
  ]);
  await store.addHouseholdItem('charges', { ...charge, from: '2030-06-16', shares: only(ana) });
  for (const kind of ['refuels', 'maintenance']) await store.addHouseholdItem('charges', { kind, placeId: car.id, from: '2030-06-01', shares: only(ana) });
  await store.endContract(phone.id, { to: '2030-06-15' });
  assert.deepEqual([await names('2030-06-15'), await names('2030-06-14')], [[], ['water', 'mobile']]);
  const food = await store.addFood(2030, { month: 6, amount: 5, payerId: rui });
  await refuses([[() => leave(), 'paidAfterEnd']]);
  await store.updateFood(2030, food.id, { ...food, month: 5 });
  const repair = { carId: car.id, type: 'repair', date: '2030-06-16', month: '2030-06', amount: 9, payerId: rui };
  const cost = await store.addCarEntry('maintenance', repair);
  await refuses([[() => leave(), 'paidAfterEnd']]);
  await store.updateCarEntry('maintenance', cost.id, { ...repair, date: '2030-06-15' });
  assert.deepEqual([(await leave()).endedOn, (await store.getMembers()).length], ['2030-06-15', 2]);

  // Nothing new is theirs, and what they paid stays. Someone else can be taxpayer A, and pays the food.
  await refuses([
    [() => store.addHouseholdItem('charges', { ...charge, from: '2030-07-01' }), 'memberLeft'],
    [() => store.addFood(2030, { month: 6, amount: 1, payerId: rui }), 'memberLeft'],
    [() => store.addHouseholdItem('contracts', { memberId: ana, kind: 'mobile', provider: 'A', holderId: rui, from: '2030-01-01', shares: only(ana) }), 'memberLeft'],
    [() => dummyCar(store, { ownerId: rui, model: 'Outro' }), 'memberLeft'], [() => store.addCarEntry('maintenance', repair), 'memberLeft'],
    [() => store.addCarEntry('maintenance', { ...repair, payerId: 'x' }), 'memberNotFound'],
    [() => store.removeMember(rui), 'memberInUse'],
  ]);
  await store.updateMember(ana, { ...await member(ana), taxRole: 'taxpayerA' });
  await refuses([[() => leave({ endedOn: null, endReason: null }), 'duplicateTaxRole']]);
  assert.equal((await store.addFood(2030, { month: 7, amount: 1 })).payerId, ana);
  await store.updateHouseholdItem('houses', house.id, { ...house, name: 'Casa' }); // who lived there does not stop other changes
  await leave({ endedOn: null, endReason: null, taxRole: null }); // it was a mistake
  assert.equal((await member(rui)).endedOn, null);
});

test('a new owner of a vehicle does not change who paid it before', async () => {
  const { store, ana, rui } = await family();
  const car = await dummyCar(store, { ownerId: rui });
  await store.addCarEntry('refuels', { carId: car.id, fuel: 'petrol', date: '2030-01-10', month: '2030-01', km: 1, price: null, amount: 5 });
  const paid = async () => (await store.getContributions()).find(({ year }) => year === 2030)?.members;
  const give = (ownerId) => store.updateHouseholdItem('cars', car.id, { ...car, ownerId });
  await give(ana); // nobody was chosen, so it is a correction
  assert.deepEqual(await paid(), { [ana]: 5 });
  await give(rui);
  const charge = await store.addHouseholdItem('charges', { kind: 'refuels', placeId: car.id, from: '2030-02-01', shares: only(ana) });
  await give(ana);
  assert.deepEqual(await paid(), { [rui]: 5 });
  await store.updateHouseholdItem('cars', car.id, { ...car, ownerId: ana, notes: 'x' });
  assert.deepEqual(await paid(), { [rui]: 5 });
  await store.removeHouseholdItem('charges', charge.id);
  assert.deepEqual(await paid(), { [ana]: 5 });
});

test('a new owner pays what the last one paid, from the day chosen', async () => {
  const { store, ana, rui } = await family();
  const car = await dummyCar(store, { ownerId: rui });
  const give = (ownerId, chargesFrom) => store.updateHouseholdItem('cars', car.id, { ...car, ownerId, chargesFrom });
  const charges = async () => (await store.getHousehold()).charges.map(({ kind, from, shares }) => [kind, from, shares[0].memberId === ana ? 'ana' : 'rui']);
  for (const month of ['01', '03']) {
    await store.addCarEntry('refuels', { carId: car.id, fuel: 'petrol', date: `2030-${month}-10`, month: `2030-${month}`, km: 1, price: null, amount: 5 });
    await store.addCarEntry('maintenance', { carId: car.id, type: 'repair', date: `2030-${month}-10`, month: `2030-${month}`, amount: 20 });
  }
  const paid = async () => (await store.getContributions()).find(({ year }) => year === 2030).members;
  await refuses([[() => give(ana, '2030-02-31'), 'invalidDate']]);
  await give(ana, '2030-02-01');
  assert.deepEqual([await charges(), await paid()], [[['refuels', '2030-02-01', 'ana'], ['maintenance', '2030-02-01', 'ana']], { [ana]: 25, [rui]: 25 }]);
  // What someone else pays is not of the owner, so it stays.
  const refuels = (await store.getHousehold()).charges[0];
  await store.updateHouseholdItem('charges', refuels.id, { ...refuels, shares: only(rui) });
  await give(rui, '2030-03-01');
  await give(ana, '2030-04-01');
  assert.deepEqual((await charges()).filter(([kind]) => kind === 'refuels'), [['refuels', '2030-02-01', 'rui'], ['refuels', '2030-04-01', 'ana']]);
  // Without a date it was always of the new owner.
  const other = await dummyCar(store, { ownerId: rui, model: 'Outro' });
  await store.updateHouseholdItem('cars', other.id, { ...other, ownerId: ana, chargesFrom: null });
  assert.deepEqual((await store.getHousehold()).charges.filter(({ placeId }) => placeId === other.id), []);
});

test('who was in charge of a vehicle is in charge of its refuels and of its maintenance', async () => {
  const storage = createMemoryStorage();
  const shares = only('m');
  const charge = { id: 'v', kind: 'vehicle', placeId: 'c', from: '2030-01-01', shares };
  await storage.write('household/charges', { schemaVersion: 1, charges: [charge, { ...charge, id: 'w', kind: 'water' }] });
  await storage.write('household/amounts', { schemaVersion: 1, amounts: [{ id: 'a', kind: 'condominium', amount: 5 }] });
  await storage.write('years/2030/vehicle-refuels', { schemaVersion: 1, year: 2030, entries: [{ id: 'r', amount: 5 }] });
  await migrate(storage);
  const { schemaVersion, charges } = await storage.read('household/charges');
  assert.deepEqual([schemaVersion, charges.map(({ kind }) => kind), new Set(charges.map(({ id }) => id)).size], [2, ['refuels', 'maintenance', 'water'], 3]);
  assert.equal((await storage.read('household/amounts')).amounts[0].dueDay, null);
  assert.deepEqual((await storage.read('years/2030/vehicle-refuels')).entries, [{ payerId: null, id: 'r', amount: 5 }]);
  assert.equal(await migrate(storage), null);
});

test('a closed year keeps who paid it', async () => {
  const { store, ana, rui, house } = await family();
  const car = await dummyCar(store);
  await store.addCarEntry('refuels', { carId: car.id, fuel: 'petrol', date: '2020-01-01', month: '2020-01', km: 1, price: null, amount: 5 });
  const charge = await store.addHouseholdItem('charges', { kind: 'water', placeId: house.id, from: '2020-01-01', shares: only(ana) });
  await store.updateBill(2020, 'water', house.id, 0, { amount: 10 });
  await store.closeYear(2020);
  await store.updateHouseholdItem('charges', charge.id, { ...charge, shares: only(rui) });
  assert.deepEqual((await store.getContributions()).find(({ year }) => year === 2020).members, { [ana]: 15 });
});

test('contracts saved before are converted, and the phone of a house stays until it ends', async () => {
  const storage = createMemoryStorage();
  const contract = { id: 'c', houseId: 'h', kind: 'mobile', provider: 'A', from: '2020-01-01', to: null };
  await storage.write('household/members', { schemaVersion: 6, members: [{ id: 'm', name: 'Ana', nif: null, gender: null, taxRole: null, endedOn: null, endReason: null, occupations: [], socialSecurity: null, civilStatus: null, relatives: [] }] });
  await storage.write('household/properties', { schemaVersion: 3, properties: [{ id: 'h', name: 'Casa', residents: ['m'], owners: [] }] });
  await storage.write('household/contracts', { schemaVersion: 1, contracts: [contract] });
  await migrate(storage);
  assert.equal(await migrate(storage), null);
  const store = createStore(storage);
  assert.deepEqual((await store.getHousehold()).contracts, [{ memberId: null, lineId: null, phone: '', amount: null, holderId: null, linkedTo: null, ...contract }]);
  await store.updateBill(2030, 'mobile', 'h', 0, { amount: 10, paid: true });
  await store.updateHouseholdItem('contracts', 'c', { ...contract, holderId: 'm' });
  await store.endContract('c', { to: '2030-01-31' });
  await store.addHouseholdItem('contracts', { memberId: 'm', kind: 'mobile', provider: 'A', holderId: 'm', from: '2030-02-01', shares: only('m') });
});
