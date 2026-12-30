// Converts a data folder of an earlier version. Everything is copied to backup/<date>/ first.
import { randomUUID } from 'node:crypto';
import { withPlaceCodes } from './catalog.js';
import { CLOSING_VERSION } from './closing.js';
import { AMOUNTS_VERSION, CHARGES_VERSION, CONTRACTS_VERSION, MEMBERS_VERSION, PROPERTIES_VERSION, VEHICLES_VERSION } from './household.js';
import { COSTS_VERSION, TARIFFS_VERSION } from './store.js';
import { emptyRegistration } from '../public/js/car.js';
import { emptyAddress, emptyTaxRecord, supplierOf } from '../public/js/household.js';
import { splitName } from '../public/js/members.js';

const COPIED = [
  [/^years\/(\d{4})$/, (year) => `years/${year}/overview`],
  [/^expenses\/(\d{4})\/food$/, (year) => `years/${year}/food`],
];
const CAR_LISTS = { refuels: 'car-refuels', maintenance: 'car-maintenance' };
const BUDGET_PREFERENCES = ['noCar', 'tariffsChecked'];

const listKeys = async (storage) => (await storage.keys('')).filter((key) => !key.startsWith('backup/'));

const convertMember = (member) => ({ gender: null, taxRole: null, ...member });
/** The type was not kept before: it is asked for when the property is edited. */
const convertProperty = (house) => ({ type: null, ...house });
/** Before, "electric" was one of the fuels and a mark said if there was a plug. */
function convertVehicle({ plugIn, ...car }) {
  if (car.electrification) return car;
  const burned = car.fuels.filter((fuel) => fuel !== 'electric');
  let electrification = 'none';
  if (burned.length < car.fuels.length) electrification = burned.length ? (plugIn ? 'phev' : 'hev') : 'bev';
  return { ...car, kind: 'car', electrification, fuels: electrification === 'hev' ? burned : car.fuels };
}

/** Before there was only one name, which is still what the pages show. */
const completeMember = (member) => ({ ...splitName(member.name), nickname: '', nif: null, endedOn: null, endReason: null, occupations: [], socialSecurity: null, civilStatus: null, relatives: [], ...convertMember(member) });
const completeProperty = (house) => ({
  owners: [], mainHome: false, purchasePrice: null, taxRecord: emptyTaxRecord(), ...convertProperty(house), address: withPlaceCodes(house.address ?? emptyAddress()),
});
/** In whose name a contract is was not kept before: it is asked for when the contract is edited. */
const completeContract = (contract) => ({ memberId: null, lineId: null, phone: '', amount: null, holderId: null, linkedTo: null, ...contract });
const completeVehicle = (car) => ({ endedOn: null, endReason: null, firstPayerId: null, registration: emptyRegistration(), ...car });

/** Who was in charge of a vehicle paid everything of it. Now its refuels and its maintenance are apart. */
const splitCharges = (charges) => charges.flatMap((charge) => (charge.kind === 'vehicle' ? [{ ...charge, kind: 'refuels' }, { ...charge, id: randomUUID(), kind: 'maintenance' }] : [charge]));
const completeCosts = (saved) => ({ ...saved, schemaVersion: COSTS_VERSION, entries: saved.entries.map((entry) => ({ payerId: null, ...entry })) });

/** Until version 1, each year was one file and everything else was apart. */
async function splitYears(storage, { copies, cars, config }) {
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
  return old.length;
}

/**
 * Until version 2, the settings were all in "config", and there were only houses and cars. Each step can be repeated
 * after an interruption, because a file is only removed when what replaces it is there.
 */
const SEPARATE = [
  [/^config$/, async (storage, key, { owners = {}, closedYears = [], preferences = {} }) => {
    const isBudget = ([name]) => BUDGET_PREFERENCES.includes(name);
    const entries = Object.entries(preferences);
    await storage.write('settings/budget', { schemaVersion: 1, owners, closedYears, ...Object.fromEntries(entries.filter(isBudget)) });
    await storage.write('settings/application', { schemaVersion: 1, ...Object.fromEntries(entries.filter((entry) => !isBudget(entry))) });
    await storage.remove(key);
  }],
  [/^household\/houses$/, async (storage, key, { houses }) => {
    await storage.write('household/properties', { schemaVersion: PROPERTIES_VERSION, properties: houses.map(completeProperty) });
    await storage.remove(key);
  }],
  [/^household\/properties$/, (storage, key, saved) =>
    storage.write(key, { ...saved, schemaVersion: PROPERTIES_VERSION, properties: saved.properties.map(completeProperty) }), PROPERTIES_VERSION],
  [/^household\/cars$/, async (storage, key, { cars }) => {
    await storage.write('household/vehicles', { schemaVersion: VEHICLES_VERSION, vehicles: cars.map(convertVehicle).map(completeVehicle) });
    await storage.remove(key);
  }],
  [/^household\/vehicles$/, (storage, key, saved) =>
    storage.write(key, { ...saved, schemaVersion: VEHICLES_VERSION, vehicles: saved.vehicles.map(completeVehicle) }), VEHICLES_VERSION],
  [/^years\/\d{4}\/car-(refuels|maintenance)$/, async (storage, key, saved) => {
    await storage.write(key.replace('/car-', '/vehicle-'), completeCosts(saved));
    await storage.remove(key);
  }],
  [/^years\/\d{4}\/vehicle-(refuels|maintenance)$/, (storage, key, saved) => storage.write(key, completeCosts(saved)), COSTS_VERSION],
  // Until when it is paid is asked for when the amount is edited.
  [/^household\/amounts$/, (storage, key, saved) =>
    storage.write(key, { ...saved, schemaVersion: AMOUNTS_VERSION, amounts: saved.amounts.map((item) => ({ dueDay: null, ...item })) }), AMOUNTS_VERSION],
  // The company was not kept before: it is the one of the contract when the tariff started or, without a contract, it is asked for.
  [/^tariffs\/[a-z]+$/, async (storage, key, saved) => {
    const { contracts = [] } = await storage.read('household/contracts') ?? {};
    await storage.write(key, { ...saved, schemaVersion: TARIFFS_VERSION, tariffs: saved.tariffs.map((tariff) => ({ provider: supplierOf(contracts, tariff.houseId, saved.supply, tariff.from), ...tariff })) });
  }, TARIFFS_VERSION],
  [/^household\/charges$/, (storage, key, saved) =>
    storage.write(key, { ...saved, schemaVersion: CHARGES_VERSION, charges: splitCharges(saved.charges) }), CHARGES_VERSION],
  [/^household\/members$/, (storage, key, saved) =>
    storage.write(key, { ...saved, schemaVersion: MEMBERS_VERSION, members: saved.members.map(completeMember) }), MEMBERS_VERSION],
  [/^household\/contracts$/, (storage, key, saved) =>
    storage.write(key, { ...saved, schemaVersion: CONTRACTS_VERSION, contracts: saved.contracts.map(completeContract) }), CONTRACTS_VERSION],
  [/^years\/\d{4}\/closing$/, (storage, key, saved) => storage.write(key, {
    ...saved, schemaVersion: CLOSING_VERSION, amounts: saved.amounts ?? [], charges: splitCharges(saved.charges ?? []), incomes: saved.incomes ?? [], salaries: saved.salaries ?? [], absences: saved.absences ?? [], contracts: saved.contracts.map(completeContract),
    members: saved.members.map(convertMember), houses: saved.houses.map(convertProperty), cars: saved.cars.map(convertVehicle),
  }), CLOSING_VERSION],
];

/** The documents to convert: those with an old name, and those with an old version. */
async function toSeparate(storage, keys) {
  const found = [];
  for (const key of keys) {
    const [, convert, version] = SEPARATE.find(([pattern]) => pattern.test(key)) ?? [];
    if (!convert) continue;
    const saved = await storage.read(key);
    if (!version || saved.schemaVersion < version) found.push(() => convert(storage, key, saved));
  }
  return found;
}

/** Returns what was done, or null when there was nothing to convert. */
export async function migrate(storage, now = new Date()) {
  const keys = await listKeys(storage);
  const config = await storage.read('config');
  const copies = keys.flatMap((key) => COPIED.filter(([pattern]) => pattern.test(key)).map(([pattern, target]) => [key, target(pattern.exec(key)[1])]));
  const cars = keys.filter((key) => /^car\/(cars|refuels|maintenance)$/.test(key));
  // Bills and readings did not belong to a house, so they cannot be converted alone. They are never removed.
  const left = keys.filter((key) => /^(expenses\/\d{4}\/(?!food$)|readings\/)/.test(key));
  const isFirst = copies.length > 0 || cars.length > 0 || Boolean(config?.members);
  if (!isFirst && !(await toSeparate(storage, keys)).length) return left.length ? { backup: null, changed: 0, left } : null;

  const backup = `backup/${now.toISOString().slice(0, 19).replaceAll(':', '-')}`;
  for (const key of keys) await storage.write(`${backup}/${key}`, await storage.read(key));

  let changed = isFirst ? await splitYears(storage, { copies, cars, config }) : 0;
  for (const convert of await toSeparate(storage, await listKeys(storage))) {
    await convert();
    changed += 1;
  }
  return { backup, changed, left };
}
