// What every storage adapter must do. A new one, such as a database, is added to ADAPTERS.
import assert from 'node:assert/strict';
import { mkdtemp, open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createJsonFiles } from '../server/storage/json-files.js';
import { createStore } from '../server/store.js';
import { createMemoryStorage } from './helpers/dummy.js';

const ADAPTERS = {
  'JSON files': async () => createJsonFiles(await mkdtemp(path.join(tmpdir(), 'family-budget-'))),
  memory: async () => createMemoryStorage(),
};

for (const [name, create] of Object.entries(ADAPTERS)) {
  test(`${name}: documents are saved, listed and changed one at a time`, async () => {
    const storage = await create();
    assert.equal(await storage.read('years/2030'), null);
    assert.deepEqual(await storage.keys('years/'), []);
    await storage.write('years/2031', { year: 2031 });
    await storage.write('years/2030', { year: 2030 });
    await storage.write('config', {});
    assert.deepEqual(await storage.keys('years/'), ['years/2030', 'years/2031']);
    assert.deepEqual(await storage.read('years/2030'), { year: 2030 });

    await Promise.all(Array.from({ length: 5 }, () => storage.update('count', (saved) => ({ n: (saved?.n ?? 0) + 1 }))));
    assert.deepEqual(await storage.read('count'), { n: 5 });

    await assert.rejects(storage.update('count', () => { throw new Error('refused'); }), /refused/);
    assert.deepEqual(await storage.read('count'), { n: 5 });
  });

  test(`${name}: the store works on it`, async () => {
    const store = createStore(await create());
    const { id } = await store.addFood(2030, { month: 0, amount: 5 });
    await store.updateFood(2030, id, { month: 1, amount: 6 });
    await store.addMember({ name: 'Ana' });
    assert.deepEqual((await store.getExpenses(2030)).food.entries, [{ id, month: 1, amount: 6, date: null, description: '' }]);
    assert.deepEqual(await store.listExpenseYears(), [2030]);
    assert.equal((await store.getConfig()).members.length, 1);
  });
}

test('JSON files: saving waits when another program, such as Dropbox, has the file open', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'family-budget-'));
  const storage = createJsonFiles(dataDir);
  await storage.write('config', { n: 1 });
  const other = await open(path.join(dataDir, 'config.json')); // Windows refuses to replace an open file
  setTimeout(() => other.close(), 150);
  await storage.write('config', { n: 2 });
  assert.deepEqual(await storage.read('config'), { n: 2 });
});
