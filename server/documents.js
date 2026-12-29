// Shared ways of reading and changing saved documents, on top of any storage adapter.
import { randomUUID } from 'node:crypto';
import { ValidationError } from './schema.js';

export function find(list, id, code = 'entryNotFound') {
  const item = list.find((candidate) => candidate.id === id);
  if (!item) throw new ValidationError(code, 404);
  return item;
}

/** Applies change(document) to a document, saves it, and returns what change returned. */
export async function edit(storage, key, prepare, change) {
  let result;
  await storage.update(key, (saved) => {
    const document = prepare(saved);
    result = change(document);
    return document;
  });
  return result;
}

/** Runs changes that read several documents one at a time, so that what they checked is still true when they save. */
export function createQueue() {
  let last = Promise.resolve();
  return (action) => {
    const run = last.then(action);
    last = run.catch(() => {});
    return run;
  };
}

/** The years that have a document with one of these names. */
export async function yearsWith(storage, pattern) {
  const years = (await storage.keys('years/')).map((key) => /^years\/(\d{4})\/([a-z-]+)$/.exec(key)).filter((match) => match && pattern.test(match[2]));
  return [...new Set(years.map(([, year]) => Number(year)))].sort();
}

/** A list of items kept in one document, such as household/properties. */
export function itemList(storage, key, schemaVersion = 1) {
  const name = key.split('/').at(-1);
  const change = (action) => edit(storage, key, (saved) => saved ?? { schemaVersion, [name]: [] }, (data) => action(data[name]));
  return {
    all: async () => (await storage.read(key))?.[name] ?? [],
    add: (values) => change((items) => {
      const item = { id: randomUUID(), ...values };
      items.push(item);
      return item;
    }),
    update: (id, values) => change((items) => Object.assign(find(items, id), values)),
    remove: (id) => change((items) => { items.splice(items.indexOf(find(items, id)), 1); }),
  };
}

/**
 * A list split by year, such as years/2030/vehicle-refuels. yearOf(item) says where each item is kept, and checkYear(year)
 * refuses changes to a year.
 */
export function yearlyList(storage, name, yearOf, checkYear, version = 1) {
  const keyOf = (year) => `years/${year}/${name}`;
  const change = (year, action) => edit(storage, keyOf(year), (saved) => saved ?? { schemaVersion: version, year, entries: [] }, (data) => action(data.entries));
  const years = () => yearsWith(storage, new RegExp(`^${name}$`));

  async function yearOfItem(id) {
    for (const year of await years()) {
      if ((await storage.read(keyOf(year))).entries.some((item) => item.id === id)) return year;
    }
    throw new ValidationError('entryNotFound', 404);
  }
  const insert = (item) => change(yearOf(item), (entries) => { entries.push(item); });
  const drop = (year, id) => change(year, (entries) => { entries.splice(entries.indexOf(find(entries, id)), 1); });

  return {
    async all() {
      const documents = await Promise.all((await years()).map((year) => storage.read(keyOf(year))));
      return documents.flatMap((document) => document.entries);
    },
    async add(values) {
      const item = { id: randomUUID(), ...values };
      await checkYear(yearOf(item));
      await insert(item);
      return item;
    },
    async update(id, values) {
      const [year, item] = [await yearOfItem(id), { id, ...values }];
      await checkYear(year);
      await checkYear(yearOf(item));
      if (yearOf(item) === year) return change(year, (entries) => Object.assign(find(entries, id), values));
      // Written in the new year before it leaves the old one, so that an interruption never loses it.
      await insert(item);
      await drop(year, id);
      return item;
    },
    async remove(id) {
      const year = await yearOfItem(id);
      await checkYear(year);
      await drop(year, id);
    },
  };
}
