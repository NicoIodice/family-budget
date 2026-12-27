// Converts a data folder of an earlier version. Everything is copied to backup/<date>/ first.
import { randomUUID } from 'node:crypto';

const COPIED = [
  [/^years\/(\d{4})$/, (year) => `years/${year}/overview`],
  [/^expenses\/(\d{4})\/food$/, (year) => `years/${year}/food`],
];
const CAR_LISTS = { refuels: 'car-refuels', maintenance: 'car-maintenance' };

/** Until version 1, each year was one file and everything else was apart. Returns what was done, or null. */
export async function migrate(storage, now = new Date()) {
  const keys = (await storage.keys('')).filter((key) => !key.startsWith('backup/'));
  const config = await storage.read('config');
  const copies = keys.flatMap((key) => COPIED.filter(([pattern]) => pattern.test(key)).map(([pattern, target]) => [key, target(pattern.exec(key)[1])]));
  const cars = keys.filter((key) => /^car\/(cars|refuels|maintenance)$/.test(key));
  // Bills and readings did not belong to a house, so they cannot be converted alone. They are never removed.
  const left = keys.filter((key) => /^(expenses\/\d{4}\/(?!food$)|readings\/)/.test(key));
  if (!copies.length && !cars.length && !config?.members) return left.length ? { backup: null, changed: 0, left } : null;

  const backup = `backup/${now.toISOString().slice(0, 19).replaceAll(':', '-')}`;
  for (const key of keys) await storage.write(`${backup}/${key}`, await storage.read(key));

  for (const [from, to] of copies) await storage.write(to, await storage.read(from));
  if (config?.members) {
    const { members, ...others } = config;
    await storage.write('household/members', { schemaVersion: 1, members });
    await storage.write('config', { ...others, schemaVersion: 2 });
  }
  for (const key of cars) {
    const list = key.split('/')[1];
    const items = (await storage.read(key))[list];
    if (list === 'cars') {
      // The owner and the model were not kept before: they are asked for when the car is edited.
      await storage.write('household/cars', { schemaVersion: 1, cars: items.map((car) => ({ id: randomUUID(), ownerId: null, make: '', model: '', version: '', plugIn: false, lpgSince: null, plate: '', ...car })) });
      continue;
    }
    for (const [year, entries] of Object.entries(Object.groupBy(items, (entry) => entry.month.slice(0, 4)))) {
      await storage.write(`years/${year}/${CAR_LISTS[list]}`, { schemaVersion: 1, year: Number(year), entries });
    }
  }
  const old = [...copies.map(([from]) => from), ...cars];
  for (const key of old) await storage.remove(key);
  return { backup, changed: old.length, left };
}
