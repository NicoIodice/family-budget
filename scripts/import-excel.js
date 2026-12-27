// Usage: npm run import -- [--force] [workbook.xlsx ...]
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { loadSettings } from '../server/config.js';
import { createJsonFiles } from '../server/storage/json-files.js';
import { createStore } from '../server/store.js';
import { findSalaries, readWorkbook } from './excel.js';

const args = process.argv.slice(2);
const force = args.includes('--force');
const { dataDir, excelDir } = loadSettings();
const store = createStore(createJsonFiles(dataDir));

let files = args.filter((arg) => arg !== '--force').map((file) => path.resolve(file));
if (!files.length) {
  files = (await readdir(excelDir))
    .filter((name) => /^[^~].*_\d{4}\.xlsx$/.test(name))
    .map((name) => path.join(excelDir, name));
}

const existing = new Set(await store.listYears());
const jobs = files.flatMap((file) => {
  const year = Number(/_(\d{4})\.xlsx$/.exec(file)?.[1]);
  if (!year) throw new Error(`${file}: the name must end with _<year>.xlsx`);
  if (existing.has(year) && !force) {
    console.log(`${year}: already imported, skipped (use --force to replace it)`);
    return [];
  }
  return [{ file, year }];
});

// Read everything before writing anything.
const results = await Promise.all(jobs.map(({ file, year }) => readWorkbook(file, year)));
for (const { data, warnings } of results) {
  await store.saveYear(data);
  console.log(`${data.year}: imported ${data.revenues.length} revenue and ${data.expenses.length} expense lines`);
  warnings.forEach((warning) => console.log(`  ! ${warning}`));

  // People are only created on the first import, so members removed later do not come back.
  if (existing.size) continue;
  for (const { name, line } of findSalaries(data)) {
    const { members, owners } = await store.getConfig();
    const member = members.find((item) => item.name === name) ?? (await store.addMember({ name }));
    if (!owners[line]) await store.setOwner(line, member.id);
  }
}
