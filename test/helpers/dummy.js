// Invented data for tests and for "npm run demo". Never put real figures or names here.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { createApp } from '../../server/app.js';
import { createStore } from '../../server/store.js';

const every = (value) => Array(12).fill(value);

export function dummyYear(year, extra = 0) {
  return {
    schemaVersion: 1,
    year,
    revenues: [
      { id: 'vencimento-ana', name: 'Vencimento Ana', values: every(1000 + extra) },
      { id: 'vencimento-rui', name: 'Vencimento Rui', values: [500, 600, 700, 0, 500, 500, 500, 500, 500, 500, 500, 500] },
      { id: 'outras', name: 'Outras receitas', values: [0, 0, 0, 0, 0, 800, 0, 0, 0, 0, 0, 800] },
    ],
    expenses: [
      { id: 'casa', name: 'Casa', values: every(400) },
      { id: 'supermercado', name: 'Supermercado', values: [300, 310, 290, 305, 320, 300, 280, 350, 300, 310, 300, 420] },
      { id: 'seguro', name: 'Seguro', values: [0, 0, 0, 500, 0, 0, 0, 0, 0, 0, 0, 0] },
      { id: 'poupancas', name: 'Poupanças', values: every(250) },
    ],
  };
}

export async function dummyStore({ years = [], members = [] } = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'family-budget-'));
  const store = createStore(dataDir);
  for (const data of years) await store.saveYear(data);
  for (const name of members) await store.addMember({ name });
  return { store, dataDir };
}

/** Starts the application on a free port; it stops when the test ends. */
export async function startApp(test, options) {
  const { store, dataDir } = await dummyStore(options);
  const server = createApp(store);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  test.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return { store, dataDir, url: `http://127.0.0.1:${server.address().port}` };
}

/** Builds a small .xlsx from rows such as { B7: 'Resumo', C7: 'JAN' }. */
export function dummyWorkbook(sheetName, cells) {
  const xml = Object.entries(cells).map(([ref, value]) => (typeof value === 'number'
    ? `<c r="${ref}"><v>${value}</v></c>`
    : `<c r="${ref}" t="s"><v>${Object.values(cells).filter((item) => typeof item === 'string').indexOf(value)}</v></c>`)).join('');
  const strings = Object.values(cells).filter((item) => typeof item === 'string').map((item) => `<si><t>${item}</t></si>`).join('');
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  return zipSync(Object.fromEntries(Object.entries({
    'xl/workbook.xml': `<workbook ${main} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<sst ${main}>${strings}</sst>`,
    'xl/worksheets/sheet1.xml': `<worksheet ${main}><sheetData><row>${xml}</row></sheetData></worksheet>`,
  }).map(([name, content]) => [name, strToU8(content)])));
}
