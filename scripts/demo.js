// Runs the application with invented data in a temporary folder, on port 3100.
import { billMonth } from '../public/js/budget.js';
import { createApp } from '../server/app.js';
import { addDummyExpenses, dummyStore, dummyTariff, dummyYear } from '../test/helpers/dummy.js';

const year = new Date().getFullYear();
const { store, dataDir } = await dummyStore({
  years: [dummyYear(year - 2, -200), dummyYear(year - 1, -100), dummyYear(year)],
  members: ['Ana', 'Rui'],
});
const [ana, rui] = (await store.getConfig()).members;
await store.setOwner('revenues:vencimento-ana', ana.id);
await store.setOwner('revenues:vencimento-rui', rui.id);
await store.setOwner('expenses:seguro', rui.id);

await addDummyExpenses(store, year - 1);
await addDummyExpenses(store, year, { factor: 1.03, months: new Date().getMonth() + 1 });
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

createApp(store).listen(3100, '127.0.0.1', () => console.log(`Demo: http://localhost:3100 (data in ${dataDir})`));
