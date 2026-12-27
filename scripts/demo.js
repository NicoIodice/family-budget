// Usage: npm run demo [-- <date> [<port>]]
// Runs the application with invented data in a temporary folder, on port 3100. A date such as 2031-01-01 replaces
// today, to see how a year starts.
import { billMonth, budgetMonth } from '../public/js/budget.js';
import { createApp } from '../server/app.js';
import { addDummyExpenses, dummyStore, dummyTariff, dummyYear } from '../test/helpers/dummy.js';

const [today, port = '3100'] = process.argv.slice(2);
if (today && Number.isNaN(Date.parse(today))) throw new Error('Usage: npm run demo -- <date> <port>, such as 2031-01-01 3101');
const now = today ? new Date(`${today}T12:00:00`) : new Date();
// In January the last full year is the one with data, and it is still open.
const year = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
const months = now.getMonth() === 0 ? 12 : now.getMonth() + 1;
const { store, dataDir } = await dummyStore({
  years: [dummyYear(year - 2, -200), dummyYear(year - 1, -100), dummyYear(year)],
  members: ['Ana', 'Rui'],
});
const [ana, rui] = (await store.getConfig()).members;
await store.setOwner('revenues:vencimento-ana', ana.id);
await store.setOwner('revenues:vencimento-rui', rui.id);
await store.setOwner('expenses:seguro', rui.id);

await addDummyExpenses(store, year - 1);
await addDummyExpenses(store, year, { factor: 1.03, months });
if (months > 1) await store.updateBill(year, 'water', months - 2, { amount: null }); // something missing
// Two receipts with lines, one of them different from the amount paid.
await store.addReceipt({ source: 'demo:1', date: `${year}-12-05`, amount: 18.4, description: 'Mercado', items: [
  { name: 'Arroz agulha', quantity: 2, unit: 'un', price: 1.5, amount: 3 }, { name: 'Maçã', quantity: 1.25, unit: 'kg', price: 2, amount: 2.5 },
  { name: 'Azeite virgem', quantity: 1, unit: 'un', price: 8.9, amount: 8.9 }, { name: 'Queijo', quantity: 0.4, unit: 'kg', price: 12.5, amount: 5 },
  { name: 'Desconto cartão', amount: -1 }] });
await store.addReceipt({ source: 'demo:2', date: `${year - 1}-11-20`, amount: 6, description: 'Mercearia', items: [
  { name: 'Arroz carolino', quantity: 1, unit: 'un', price: 1.8, amount: 1.8 }, { name: 'Maçã', quantity: 2, unit: 'kg', price: 1.9, amount: 3.8 }] });
// A car with two fuels, and refuels that continue from last year.
const car = await store.addCarItem('cars', { name: 'Carro Exemplo 1.2', year: 2010, fuels: ['petrol', 'lpg'], notes: 'GPL desde 2018' });
const lastDay = `${year}-${String(months).padStart(2, '0')}-20`;
for (let index = 0; index < 50; index += 1) {
  const date = new Date(Date.UTC(year - 1, 0, 8 + index * 15)).toISOString().slice(0, 10);
  if (date > lastDay) break;
  const fuel = index % 5 === 4 ? 'petrol' : 'lpg';
  await store.addCarItem('refuels', { carId: car.id, fuel, date, month: budgetMonth(date), km: 80_000 + index * 410, price: fuel === 'lpg' ? 0.9 : 1.8, amount: fuel === 'lpg' ? 36 + (index % 4) : 20 });
}
for (const [day, type, amount, km, title, parts] of [
  ['01-10', 'iuc', 50, null, '', []], ['03-04', 'service', 120, 90_500, 'Óleo e filtros', ['oil', 'oilFilter', 'airFilter']],
  ['05-12', 'repair', 85, 92_400, 'Sensor', []], ['06-28', 'insurance', 210, null, 'Seguro anual', []], ['09-02', 'tyres', 160, 95_800, 'Dois pneus', ['frontTyres']]]) {
  if (`${year}-${day}` <= lastDay) await store.addCarItem('maintenance', { carId: car.id, type, date: `${year}-${day}`, month: `${year}-${day.slice(0, 2)}`, amount, km, title, notes: '', parts });
}
await store.addCarItem('maintenance', { carId: car.id, type: 'service', date: `${year - 1}-02-03`, month: `${year - 1}-02`, amount: 180, km: 80_900, title: 'Revisão grande', notes: '', parts: ['lpgFilter', 'shocks', 'brakes'] });
for (const supply of ['water', 'electricity', 'gas']) {
  await store.addTariff(supply, dummyTariff(supply, `${year - 2}-01-01`));
  await store.addTariff(supply, dummyTariff(supply, `${year}-01-01`, 1.02));
  await store.addTariff(supply, dummyTariff(supply, `${year}-06-16`, 1.1));
}
// Readings from the end of last year until December, so that the last ones count for next year.
for (let index = 0; index < 14; index += 1) {
  const date = new Date(Date.UTC(year - 1, 10 + index, 20)).toISOString().slice(0, 10);
  await store.addReading('water', { date, billMonth: billMonth('water', date), values: { water: 200 + index * 11 } });
  const start = `${date.slice(0, 7)}-04`;
  await store.addReading('endesa', { date: start, billMonth: date.slice(0, 7), values: { offPeak: 900 + index * 60, peak: 400 + index * 30, mid: 1500 + index * 90, gas: 300 + index * 20 } });
}

createApp(store, { today }).listen(Number(port), '127.0.0.1', () => console.log(`Demo: http://localhost:${port} (data in ${dataDir})`));
