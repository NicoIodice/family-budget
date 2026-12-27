// Usage: npm run receipts -- <file.json>    (the format is described in README.md)
import { readFile } from 'node:fs/promises';
import { loadSettings } from '../server/config.js';
import { createJsonFiles } from '../server/storage/json-files.js';
import { createStore } from '../server/store.js';

const [file] = process.argv.slice(2);
if (!file) throw new Error('Usage: npm run receipts -- <file.json>');
const receipts = JSON.parse(await readFile(file, 'utf8'));
const store = createStore(createJsonFiles(loadSettings().dataDir));

const count = { added: 0, completed: 0, skipped: 0, refused: 0 };
for (const [index, receipt] of receipts.entries()) {
  try {
    const { result, difference } = await store.addReceipt(receipt);
    count[result] += 1;
    if (difference) console.log(`  ! receipt ${index + 1} (${receipt.date}): the lines and the total differ by ${difference}`);
  } catch (error) {
    count.refused += 1;
    console.log(`  ! receipt ${index + 1} (${receipt?.date}): refused, ${error.message}`);
  }
}
console.log(`${count.added} added, ${count.completed} matched with a purchase typed before, ${count.skipped} already there, ${count.refused} refused`);
if (count.refused) process.exitCode = 1;
