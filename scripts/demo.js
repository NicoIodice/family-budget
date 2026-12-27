// Runs the application with invented data in a temporary folder, on port 3100.
import { createApp } from '../server/app.js';
import { dummyStore, dummyYear } from '../test/helpers/dummy.js';

const year = new Date().getFullYear();
const { store, dataDir } = await dummyStore({
  years: [dummyYear(year - 2, -200), dummyYear(year - 1, -100), dummyYear(year)],
  members: ['Ana', 'Rui'],
});
const [ana, rui] = (await store.getConfig()).members;
await store.setOwner('revenues:vencimento-ana', ana.id);
await store.setOwner('revenues:vencimento-rui', rui.id);
await store.setOwner('expenses:seguro', rui.id);

createApp(store).listen(3100, '127.0.0.1', () => console.log(`Demo: http://localhost:3100 (data in ${dataDir})`));
