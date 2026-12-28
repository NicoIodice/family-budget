// Opens a data folder: converts what an earlier version saved, and makes sure the lists of companies and vehicles are there.
import { prepareCatalog } from './catalog.js';
import { migrate } from './migrate.js';
import { createJsonFiles } from './storage/json-files.js';
import { createStore } from './store.js';

export async function openStore(dataDir) {
  const storage = createJsonFiles(dataDir);
  const done = await migrate(storage);
  if (done?.backup) console.log(`Data converted to the layout of this version. The files as they were are in ${done.backup}.`);
  if (done?.left.length) console.log(`Not converted, because they have no house: ${done.left.join(', ')}`);
  await prepareCatalog(storage);
  return createStore(storage);
}
