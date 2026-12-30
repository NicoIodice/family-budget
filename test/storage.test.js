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
    await storage.write('years/2029', {});
    await storage.remove('years/2029');
    await storage.remove('years/2029');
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
    assert.deepEqual((await store.getExpenses(2030)).food.entries, [{ id, month: 1, amount: 6, date: null, description: '', houseId: null, payerId: null, items: [] }]);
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

test('food saved before receipts had lines is converted', async () => {
  const storage = createMemoryStorage();
  const old = { id: 'a', month: 0, amount: 5, date: null, description: '' };
  await storage.write('years/2030/food', { schemaVersion: 1, year: 2030, table: 'food', entries: [old] });
  const store = createStore(storage);
  assert.deepEqual((await store.getExpenses(2030)).food.entries, [{ ...old, items: [], payerId: null }]);
  await store.addFood(2030, { month: 1, amount: 1 });
  const saved = await storage.read('years/2030/food');
  assert.deepEqual([saved.schemaVersion, saved.entries[0]], [4, { ...old, items: [], payerId: null }]);
  // Version 4 added the VAT of each line.
  const item = { name: 'Arroz', quantity: null, unit: 'un', price: null, amount: 5 };
  await storage.write('years/2031/food', { schemaVersion: 3, year: 2031, entries: [{ ...old, payerId: null, items: [item] }] });
  assert.deepEqual((await store.getExpenses(2031)).food.entries[0].items, [{ ...item, vat: null }]);
});

test('receipts read from email are added once, and complete purchases typed before', async () => {
  const store = createStore(createMemoryStorage());
  const receipt = { source: 'mail:1', date: '2030-03-05', amount: 4, description: 'Loja', items: [{ name: 'Arroz', amount: 5 }] };
  const typed = await store.addFood(2030, { month: 2, amount: 4 });
  assert.deepEqual(await store.addReceipt(receipt), { result: 'completed', difference: -1 });
  assert.equal((await store.addReceipt(receipt)).result, 'skipped');
  assert.equal((await store.addReceipt({ ...receipt, source: 'mail:2' })).result, 'added');
  assert.equal((await store.addReceipt({ ...receipt, source: 'mail:3', year: 2031, month: 1 })).result, 'added');
  assert.equal((await store.addReceipt({ ...receipt, year: 2032 })).result, 'skipped');
  const { entries } = (await store.getExpenses(2030)).food;
  assert.deepEqual([entries.length, entries[0].id, entries[0].date, entries[0].items.length], [2, typed.id, '2030-03-05', 1]);
  assert.equal((await store.getExpenses(2031)).food.entries[0].month, 0);
  for (const [change, code] of [[{ source: '' }, 'invalidSource'], [{ date: '2030-02-31' }, 'invalidDate'], [{ date: null }, 'invalidDate'], [{ items: [] }, 'invalidItems']]) {
    await assert.rejects(store.addReceipt({ ...receipt, source: 'mail:9', ...change }), new RegExp(code));
  }
});
