// Invented data for tests and for "npm run demo". Never put real figures or names here.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { createApp } from '../../server/app.js';
import { createJsonFiles } from '../../server/storage/json-files.js';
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

/** The first house of the store, which is created with its contracts when there is none. */
export async function dummyHouse(store) {
  const { houses } = await store.getHousehold();
  if (houses.length) return houses[0];
  if (!(await store.getMembers()).length) await store.addMember({ name: 'Ana' });
  const residents = (await store.getMembers()).map((member) => member.id);
  const house = await store.addHouseholdItem('houses', { name: 'Casa A', type: 'apartment', ownership: 'owned', paysCondominium: true, residents });
  for (const [kind, provider] of [['energy', 'Energia Exemplo'], ['water', 'Águas Exemplo'], ['telecom', 'Rede Exemplo']]) {
    await store.addHouseholdItem('contracts', { houseId: house.id, kind, provider, holderId: residents[0], from: '2000-01-01' });
  }
  return house;
}

/** A car of the first member, who is created when there is none. */
export async function dummyCar(store, change = {}) {
  if (!(await store.getMembers()).length) await store.addMember({ name: 'Ana' });
  const [{ id }] = await store.getMembers();
  return store.addHouseholdItem('cars', { kind: 'car', electrification: 'none', ownerId: id, make: 'Marca', model: 'A', year: 2010, fuels: ['petrol', 'lpg'], ...change });
}

/** Invented purchases and bills of one year, in the first house. */
export async function addDummyExpenses(store, year, { factor = 1, months = 12 } = {}) {
  const house = await dummyHouse(store);
  for (let month = 0; month < months; month += 1) {
    for (let index = 0; index <= month % 4; index += 1) {
      await store.addFood(year, { month, amount: (40 + 7 * index + month) * factor, description: `Loja ${index + 1}` });
    }
    const last = month === months - 1;
    for (const [kind, amount] of [['energy', 90 - month], ['water', 30 + (month % 3)], ['telecom', 35], ['condominium', 50]]) {
      await store.updateBill(year, kind, house.id, month, { amount: amount * factor });
      if (!last) await store.updateBill(year, kind, house.id, month, { paid: true });
    }
  }
}

/** Invented prices with round numbers. "factor" makes a later tariff more expensive. */
export function dummyTariff(supply, from, factor = 1, provider = supply === 'water' ? 'Águas Exemplo' : 'Energia Exemplo') {
  const prices = {
    water: { waterDay: 0.1, waterTier1: 0.5, waterTier2: 1, waterTier3: 2, waterResource: 0.1, sewageDay: 0.1, sewage: 0.5, sewageResource: 0.1, wasteDay: 0.1, waste: 0.5, wasteManagement: 0.1 },
    electricity: { energy: 0.2, powerDay: 0.3, accessDay: 0.2, audiovisualMonth: 3, dgegMonth: 0.1, energyTax: 0.001 },
    gas: { energy: 0.1, fixedDay: 0.2, accessDay: 0.1, energyTax: 0.01, subsoil: 0.01, subsoilDay: 0.01 },
  }[supply];
  const fixed = {
    water: { vatReduced: 6 },
    electricity: { discount: 10, reducedKwh: 200, vatReduced: 6, vatNormal: 23 },
    gas: { discount: 10, kwhPerM3: 11, vatReduced: 6, vatNormal: 23 },
  }[supply];
  const values = Object.fromEntries(Object.entries(prices).map(([name, price]) => [name, Number((price * factor).toFixed(6))]));
  return { from, provider, values: { ...values, ...fixed } };
}

/** Storage kept in memory: shows that the store does not depend on files. */
export function createMemoryStorage() {
  const documents = new Map();
  const read = async (key) => (documents.has(key) ? structuredClone(documents.get(key)) : null);
  const write = async (key, value) => { documents.set(key, structuredClone(value)); };
  let queue = Promise.resolve();
  return {
    read,
    write,
    update(key, change) {
      const run = queue.then(async () => write(key, change(await read(key))));
      queue = run.catch(() => {});
      return run;
    },
    remove: async (key) => { documents.delete(key); },
    keys: async (prefix) => [...documents.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}

export async function dummyStore({ years = [], members = [] } = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'family-budget-'));
  const store = createStore(createJsonFiles(dataDir));
  for (const data of years) await store.saveYear(data);
  for (const name of members) await store.addMember({ name });
  return { store, dataDir };
}

/** Starts the application on a free port, in September unless "today" is given; it stops when the test ends. */
export async function startApp(test, { today = `${new Date().getFullYear()}-09-15`, ...options } = {}) {
  const { store, dataDir } = await dummyStore(options);
  const server = createApp(store, { today });
  // After 5 seconds without requests it would close the connection, which on a slow disk can be when a test sends a change.
  server.keepAliveTimeout = 120_000;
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
