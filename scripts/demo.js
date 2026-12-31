// Usage: npm run demo [-- <date> [<port>]]
// Runs the application with invented data in a temporary folder, on port 3100. A date such as 2031-01-01 replaces
// today, to see how a year starts.
import { billMonth, budgetMonth } from '../public/js/budget.js';
import { createApp } from '../server/app.js';
import { addDummyExpenses, dummyHouse, dummyStore, dummyTariff, dummyYear } from '../test/helpers/dummy.js';

const [today, port = '3100'] = process.argv.slice(2);
if (today && Number.isNaN(Date.parse(today))) throw new Error('Usage: npm run demo -- <date> <port>, such as 2031-01-01 3101');
const now = today ? new Date(`${today}T12:00:00`) : new Date();
// In January the last full year is the one with data, and it is still open.
const year = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
const months = now.getMonth() === 0 ? 12 : now.getMonth() + 1;
const { store, dataDir } = await dummyStore({
  years: [dummyYear(year - 2, -200), dummyYear(year - 1, -100), dummyYear(year)],
  members: ['Ana', 'Rui', 'Eva'],
});
const [ana, rui, eva] = (await store.getConfig()).members;
await store.updateMember(ana.id, { name: 'Ana', gender: 'female', taxRole: 'taxpayerA', relatives: [{ memberId: rui.id, relation: 'spouse' }] });
await store.updateMember(rui.id, { name: 'Rui', gender: 'male', taxRole: 'taxpayerB' });
await store.updateMember(ana.id, { ...(await store.getMembers()).find(({ id }) => id === ana.id), occupations: ['employee', 'freelancer'] });
await store.updateMember(eva.id, { name: 'Eva', gender: 'female', taxRole: 'dependent', civilStatus: 'single', relatives: [{ memberId: ana.id, relation: 'parent' }, { memberId: rui.id, relation: 'parent' }] });
await store.setOwner('revenues:vencimento-ana', ana.id);
await store.setOwner('revenues:vencimento-rui', rui.id);
await store.setOwner('expenses:seguro', rui.id);

const house = await dummyHouse(store);
await store.updateHouseholdItem('houses', house.id, { ...house, mainHome: true, owners: [ana.id, rui.id] });
const beach = await store.addHouseholdItem('houses', { name: 'Casa da praia', type: 'house', ownership: 'owned', paysCondominium: false, residents: [ana.id, rui.id, eva.id], owners: [rui.id], purchasePrice: 90000 });
await store.addHouseholdItem('loans', { houseId: beach.id, date: null, debt: 0 }); // paid
await store.addHouseholdItem('loans', { houseId: house.id, date: `${year - 1}-01-01`, debt: 60000 });
await store.addHouseholdItem('loans', { houseId: house.id, date: `${year}-03-10`, repaid: 5000, debt: 51000 });
await addDummyExpenses(store, year - 1);
await addDummyExpenses(store, year, { factor: 1.03, months });
if (months > 1) await store.updateBill(year, 'water', house.id, months - 2, { amount: null }); // something missing
// A rented house where only one of them lives, that changed company this year.
const flat = await store.addHouseholdItem('houses', { name: 'Estúdio', type: 'apartment', ownership: 'rented', paysCondominium: false, residents: [rui.id], from: `${year - 1}-01-01` });
await store.addHouseholdItem('contracts', { houseId: flat.id, kind: 'electricity', provider: 'Luz Antiga', holderId: rui.id, from: `${year - 1}-01-01`, to: `${year}-02-28` });
await store.addHouseholdItem('contracts', { houseId: flat.id, kind: 'electricity', provider: 'Luz Nova', holderId: rui.id, from: `${year}-03-01` });
await store.addHouseholdItem('contracts', { houseId: flat.id, kind: 'water', provider: 'Águas Exemplo', holderId: rui.id, from: `${year - 1}-01-01` });
// The rent went up in July, and a garage is rented to someone else.
const garage = await store.addHouseholdItem('houses', { name: 'Garagem', type: 'garage', ownership: 'letOut', paysCondominium: true, residents: [], from: `${year - 2}-05-10`,
  owners: [ana.id, rui.id], address: { street: 'Rua Exemplo, 1, Cave', postalCode: '0000-000', locality: 'Localidade', parish: 'Freguesia Exemplo', municipality: 'Concelho', district: '11 - Lisboa', country: 'Portugal' },
  taxRecord: { initialValue: 9000, taxValue: 9500.5, buildingId: 'U-000-A', buildingType: 'urban', article: '000', fraction: 'A', floor: 'Cave', matrixYear: 1999 } });
for (const [houseId, kind, amount, from] of [
  [flat.id, 'rent', 600, `${year - 1}-01-01`], [flat.id, 'rent', 620, `${year}-07-01`], [house.id, 'mortgage', 410, `${year - 1}-01-01`], [house.id, 'condominium', 45, `${year - 1}-01-01`], [house.id, 'condominium', 50, `${year}-01-01`],
  [garage.id, 'rentIncome', 80, `${year - 1}-03-01`], [garage.id, 'rentIncome', 85, `${year}-03-01`], [garage.id, 'condominium', 12, `${year - 1}-01-01`],
]) await store.addHouseholdItem('amounts', { houseId, kind, amount, from, ...(kind === 'condominium' && { dueDay: 8 }) });
for (let month = 0; month < months; month += 1) {
  await store.updateBill(year - 1, 'electricity', flat.id, month, { amount: 31 + month });
  await store.updateBill(year, 'electricity', flat.id, month, { amount: 30 + month });
  await store.updateBill(year, 'water', flat.id, month, { amount: 14 });
  if (month < months - 1) await store.updateBill(year, 'rent', flat.id, month, { amount: month < 6 ? 600 : 620, paid: true });
  await store.updateBill(year, 'condominium', garage.id, month, { amount: 12, paid: true });
  await store.addFood(year, { month, amount: 22 + month, description: 'Estúdio', houseId: flat.id, payerId: rui.id });
}
// Who pays what: it changed in the middle of the year, and one bill is divided. The phones belong to their members.
const only = (member) => [{ memberId: member.id, percent: 100 }];
for (const [kind, placeId, from, shares] of [
  ['food', 'family', `${year - 2}-01-01`, [{ memberId: ana.id, percent: 55 }, { memberId: rui.id, percent: 45 }]],
  ['water', house.id, `${year - 2}-01-01`, only(ana)], ['water', house.id, `${year}-06-01`, only(rui)], ['energy', house.id, `${year - 2}-01-01`, only(rui)],
  ['telecom', house.id, `${year - 2}-01-01`, [{ memberId: ana.id, percent: 60 }, { memberId: rui.id, percent: 40 }]], ['condominium', house.id, `${year - 2}-01-01`, only(ana)],
  ['rent', flat.id, `${year - 1}-01-01`, only(rui)], ['electricity', flat.id, `${year - 1}-01-01`, only(rui)],
]) await store.addHouseholdItem('charges', { kind, placeId, from, shares });
const line = (await store.getHousehold()).contracts.find(({ kind }) => kind === 'telecom');
await store.updateHouseholdItem('contracts', line.id, { ...line, amount: 36 });
for (const [member, payer, provider] of [[ana, ana, line.provider], [rui, rui, 'Outra Rede'], [eva, ana, line.provider]]) {
  await store.addHouseholdItem('contracts', { memberId: member.id, kind: 'mobile', provider, amount: 10, holderId: payer.id, linkedTo: provider === line.provider ? line.id : null, from: `${year}-01-01`, shares: only(payer) });
  for (let month = 0; month < months; month += 1) await store.updateBill(year, 'mobile', member.id, month, { amount: 10 });
  for (let month = 0; month < months - 1; month += 1) await store.updateBill(year, 'mobile', member.id, month, { paid: true });
}
await store.addHouseholdItem('contracts', { memberId: rui.id, kind: 'mobile', phone: 'Trabalho', provider: line.provider, amount: 15, holderId: rui.id, linkedTo: line.id, from: `${year}-02-01`, shares: only(rui),
  insurance: { provider: 'Seguros Exemplo', amount: 4.5 } });
await store.addHouseholdItem('contracts', { memberId: ana.id, kind: 'phoneinsurance', provider: line.provider, holderId: ana.id, linkedTo: line.id, from: `${year}-03-01`, to: `${year}-08-31`, shares: only(ana) });
for (const [member, kind, amount, from, once, name = ''] of [
  [ana, 'other', 313, `${year}-09`, true, 'Venda de bicicleta'], [ana, 'freelance', 113, `${year}-02`, false, 'Cliente Exemplo'], [ana, 'freelance', 123, `${year}-05`, true, 'Tradução'],
  [ana, 'freelance', 133, `${year}-10`, true], [ana, 'freelance', 143, `${year - 1}-11`, true, 'Revisão'],
]) await store.addHouseholdItem('incomes', { memberId: member.id, kind, name, amount, once, from, to: null });
const salary = { memberId: ana.id, employer: 'Empresa Exemplo', base: 1713, socialSecurity: 11, taxSituation: 'twoEarners', dependants: 1, deductions: 13, holidayBonus: { amount: null, month: 7 }, christmasBonus: { amount: null, month: 11 },
  prize: { percent: 7, amount: null, social: false, months: [4, 9] }, payDay: 26, mealRate: 7, carnival: true, municipalHoliday: '06-24', to: null };
await store.addHouseholdItem('salaries', { ...salary, from: `${year - 1}-01` });
await store.addHouseholdItem('salaries', { ...salary, base: 1813, from: `${year}-03` });
await store.addHouseholdItem('absences', { memberId: ana.id, year, periods: [{ from: `${year}-04-20`, to: null }, { from: `${year}-08-03`, to: `${year}-08-14` }] });
await store.updateMember(eva.id, { ...(await store.getMembers()).find(({ id }) => id === eva.id), occupations: ['inactive'], socialSecurity: false });
// Two receipts with lines, one of them different from the amount paid.
await store.addReceipt({ source: 'demo:1', date: `${year}-12-05`, amount: 18.4, description: 'Mercado', items: [
  { name: 'Arroz agulha', quantity: 2, unit: 'un', price: 1.5, vat: 6, amount: 3 }, { name: 'Maçã', quantity: 1.25, unit: 'kg', price: 2, vat: 6, amount: 2.5 },
  { name: 'Azeite virgem', quantity: 1, unit: 'un', price: 8.9, amount: 8.9 }, { name: 'Queijo', quantity: 0.4, unit: 'kg', price: 12.5, vat: 23, amount: 5 },
  { name: 'Desconto cartão', amount: -1 }] });
await store.addReceipt({ source: 'demo:2', date: `${year - 1}-11-20`, amount: 6, description: 'Mercearia', items: [
  { name: 'Arroz carolino', quantity: 1, unit: 'un', price: 1.8, amount: 1.8 }, { name: 'Maçã', quantity: 2, unit: 'kg', price: 1.9, amount: 3.8 }] });
// A car with two fuels, and refuels that continue from last year.
const car = await store.addHouseholdItem('cars', { kind: 'car', electrification: 'none', ownerId: ana.id, make: 'Exemplo', model: 'Um', version: '1.2', year: 2010, fuels: ['petrol', 'lpg'], lpgSince: 2018, plate: '00-AA-00',
  registration: { date: '2010-03-15', color: 'Azul', category: 'light', engineSize: 1200, chassis: 'XXX00000000000001', power: 60, grossWeight: 1500, towingWeight: 700, co2: 150, co2Method: 'NEDC', wankel: false } });
const boat = await store.addHouseholdItem('cars', { kind: 'boat', electrification: 'none', ownerId: ana.id, make: 'Exemplo', model: 'Quatro', year: 2001, fuels: ['diesel'] });
await store.updateHouseholdItem('cars', boat.id, { ...boat, endedOn: `${year - 1}-06-30`, endReason: 'scrapped' });
const hybrid = await store.addHouseholdItem('cars', { kind: 'car', electrification: 'phev', ownerId: rui.id, make: 'Exemplo', model: 'Dois', year: 2023, fuels: ['petrol'] });
await store.addHouseholdItem('cars', { kind: 'bicycle', electrification: 'none', ownerId: eva.id, make: 'Exemplo', model: 'Três', year: 2022, fuels: [] });
await store.addCarEntry('refuels', { carId: hybrid.id, fuel: 'electric', date: `${year}-01-06`, month: `${year}-01`, km: 9000, price: 0.2, amount: 6 });
await store.addCarEntry('refuels', { carId: hybrid.id, fuel: 'petrol', date: `${year}-01-08`, month: `${year}-01`, km: 9100, price: 1.8, amount: 45 });
const lastDay = `${year}-${String(months).padStart(2, '0')}-20`;
for (let index = 0; index < 50; index += 1) {
  const date = new Date(Date.UTC(year - 1, 0, 8 + index * 15)).toISOString().slice(0, 10);
  if (date > lastDay) break;
  const fuel = index % 5 === 4 ? 'petrol' : 'lpg';
  await store.addCarEntry('refuels', { carId: car.id, fuel, date, month: budgetMonth(date), km: 80_000 + index * 410, price: fuel === 'lpg' ? 0.9 : 1.8, amount: fuel === 'lpg' ? 36 + (index % 4) : 20 });
}
await store.addCarEntry('maintenance', { carId: hybrid.id, type: 'repair', date: `${year}-01-09`, month: `${year}-01`, amount: 30, km: 9100, title: 'Lâmpada', notes: '', parts: [], payerId: eva.id });
for (const [day, type, amount, km, title, parts] of [
  ['01-10', 'iuc', 50, null, '', []], ['03-04', 'service', 120, 90_500, 'Óleo e filtros', ['oil', 'oilFilter', 'airFilter']],
  ['05-12', 'repair', 85, 92_400, 'Sensor', []], ['06-28', 'insurance', 210, null, 'Seguro anual', []], ['09-02', 'repair', 160, 95_800, 'Dois pneus', ['frontTyres']]]) {
  if (`${year}-${day}` <= lastDay) await store.addCarEntry('maintenance', { carId: car.id, type, date: `${year}-${day}`, month: `${year}-${day.slice(0, 2)}`, amount, km, title, notes: '', parts });
}
await store.addCarEntry('maintenance', { carId: car.id, type: 'repair', date: `${year - 2}-04-11`, month: `${year - 2}-04`, amount: 240, km: 72_300, title: 'Quatro pneus', notes: 'Oficina Exemplo', parts: ['frontTyres', 'rearTyres'] });
await store.addCarEntry('maintenance', { carId: car.id, type: 'service', date: `${year - 1}-02-03`, month: `${year - 1}-02`, amount: 180, km: 80_900, title: 'Revisão grande', notes: '', parts: ['lpgFilter', 'shocks', 'brakes'] });
for (const supply of ['water', 'electricity', 'gas']) for (const houseId of [house.id, flat.id]) {
  await store.addTariff(supply, { houseId, ...dummyTariff(supply, `${year - 2}-01-01`) });
  await store.addTariff(supply, { houseId, ...dummyTariff(supply, `${year}-01-01`, 1.02) });
  await store.addTariff(supply, { houseId, ...dummyTariff(supply, `${year}-06-16`, 1.1, houseId === flat.id && supply === 'electricity' ? 'Luz Nova' : undefined) });
}
// Readings from the end of last year until December, so that the last ones count for next year.
for (let index = 0; index < 14; index += 1) {
  const date = new Date(Date.UTC(year - 1, 10 + index, 20)).toISOString().slice(0, 10);
  await store.addReading('water', { houseId: house.id, date, billMonth: billMonth('water', date), values: { water: 200 + index * 11 } });
  const start = `${date.slice(0, 7)}-04`;
  await store.addReading('energy', { houseId: house.id, date: start, billMonth: date.slice(0, 7), values: { offPeak: 900 + index * 60, peak: 400 + index * 30, mid: 1500 + index * 90, gas: 300 + index * 20 } });
}

createApp(store, { today }).listen(Number(port), '127.0.0.1', () => console.log(`Demo: http://localhost:${port} (data in ${dataDir})`));
