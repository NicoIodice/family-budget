import { randomUUID } from 'node:crypto';
import { EXPENSE_TABLES, METERS, sum } from '../public/js/budget.js';
import { SUPPLIES } from '../public/js/tariffs.js';
import {
  DEFAULT_CONFIG, ValidationError, checkExpenseYear, validateBill, validateCar, validateEntry, validateItems, validateMaintenance,
  validateMember, validatePreferences, validateReading, validateRefuel, validateTariff, validateYear,
} from './schema.js';

const BILL_TABLES = Object.keys(EXPENSE_TABLES).filter((table) => EXPENSE_TABLES[table] === 'bills');
const emptyTable = (table) => (EXPENSE_TABLES[table] === 'bills'
  ? { months: Array.from({ length: 12 }, () => ({ amount: null, paid: false })) }
  : { entries: [] });
const VERSIONS = { food: 2 };

/** Converts files saved by earlier versions. Food version 2 added the lines of each receipt. */
function upgrade(table, saved) {
  if (table !== 'food' || !saved || saved.schemaVersion >= 2) return saved;
  return { ...saved, schemaVersion: 2, entries: saved.entries.map((entry) => ({ ...entry, items: [] })) };
}

/**
 * Everything the application can read and save. It works with any storage adapter (see storage/json-files.js).
 * Each document is kept apart:
 *   config                     members, line ownership and preferences
 *   years/<year>               the overview of one budget year
 *   expenses/<year>/<table>    one expense table (food, water, ...) of one year
 *   readings/<meter>           every reading of one meter, because consumption continues from year to year
 *   car/<list>                 the cars, and the refuels and maintenance of all years, because distances continue
 *   tariffs/<supply>           the prices of water, electricity or gas, with the date each started
 */
export function createStore(storage) {
  const expenseKey = (year, table) => `expenses/${year}/${table}`;

  async function getConfig() {
    const saved = (await storage.read('config')) ?? {};
    return withDefaults(saved);
  }

  const withDefaults = (saved) => ({
    ...structuredClone(DEFAULT_CONFIG),
    ...saved,
    preferences: { ...DEFAULT_CONFIG.preferences, ...saved?.preferences },
  });

  /** Applies change(document) to a document, saves it, and returns what change returned. */
  async function edit(key, prepare, change) {
    let result;
    await storage.update(key, (saved) => {
      const document = prepare(saved);
      result = change(document);
      return document;
    });
    return result;
  }

  const updateConfig = (change) => edit('config', withDefaults, change);

  const updateExpenses = async (year, table, change) => edit(
    expenseKey(checkExpenseYear(year), table),
    (saved) => upgrade(table, saved) ?? { schemaVersion: VERSIONS[table] ?? 1, year, table, ...emptyTable(table) },
    change,
  );

  const readTable = async (year, table) => upgrade(table, await storage.read(expenseKey(year, table)));

  const readCarList = async (list) => (await storage.read(`car/${list}`))?.[list] ?? [];
  const updateCarList = (list, change) => edit(`car/${list}`, (saved) => saved ?? { schemaVersion: 1, [list]: [] }, (data) => change(data[list]));

  /** The check for an item of one of the car lists. */
  async function carValidator(list, id) {
    if (list === 'cars') {
      const used = new Set((await readCarList('refuels')).filter((refuel) => refuel.carId === id).map((refuel) => refuel.fuel));
      return (input) => {
        const car = validateCar(input);
        if ([...used].some((fuel) => !car.fuels.includes(fuel))) throw new ValidationError('fuelInUse', 409);
        return car;
      };
    }
    const validate = { refuels: validateRefuel, maintenance: validateMaintenance }[list];
    if (!validate) throw new ValidationError('notFound', 404);
    const cars = await readCarList('cars');
    return (input) => validate(input, cars);
  }

  /** The years with expenses, including those of the car. */
  async function listExpenseYears() {
    const years = (await storage.keys('expenses/')).map((key) => Number(/^expenses\/(\d{4})\/[a-z]+$/.exec(key)?.[1]));
    const entries = (await Promise.all(['refuels', 'maintenance'].map(readCarList))).flat();
    return [...new Set([...years.filter(Boolean), ...entries.map((entry) => Number(entry.month.slice(0, 4)))])].sort();
  }

  /** Every purchase of every year, with the budget year it belongs to. */
  async function listFood() {
    const years = await listExpenseYears();
    const tables = await Promise.all(years.map((year) => readTable(year, 'food')));
    return tables.flatMap((table, index) => (table?.entries ?? []).map((entry) => ({ year: years[index], ...entry })));
  }

  const updateReadings = async (meter, change) => {
    if (!Object.hasOwn(METERS, meter)) throw new ValidationError('notFound', 404);
    return edit(`readings/${meter}`, (saved) => saved ?? { schemaVersion: 1, meter, readings: [] }, change);
  };

  const updateTariffs = async (supply, change) => {
    if (!Object.hasOwn(SUPPLIES, supply)) throw new ValidationError('notFound', 404);
    return edit(`tariffs/${supply}`, (saved) => saved ?? { schemaVersion: 1, supply, tariffs: [] }, change);
  };

  function find(list, id, code) {
    const item = list.find((candidate) => candidate.id === id);
    if (!item) throw new ValidationError(code, 404);
    return item;
  }
  const findMember = (config, id) => find(config.members, id, 'memberNotFound');

  return {
    getConfig,

    async listYears() {
      return (await storage.keys('years/'))
        .filter((key) => /^years\/\d{4}$/.test(key))
        .map((key) => Number(key.slice(-4)));
    },

    getYear: (year) => storage.read(`years/${year}`),
    saveYear: async (data) => storage.write(`years/${data.year}`, validateYear(data)),

    /**
     * Marks a year as finished and opens the next one, whose overview starts with the same lines and values. A next
     * year that already exists is kept as it is, and the closed year can still be edited.
     */
    async closeYear(year) {
      const [overview, expenseYears] = [await storage.read(`years/${year}`), await listExpenseYears()];
      if (!overview && !expenseYears.includes(year)) throw new ValidationError('yearNotFound', 404);
      if (overview) {
        await storage.update(`years/${year + 1}`, (saved) => saved ?? validateYear({ ...overview, year: year + 1 }));
      }
      return updateConfig((config) => {
        config.closedYears = [...new Set([...config.closedYears, year])].sort();
        return { closedYears: config.closedYears };
      });
    },

    listExpenseYears,

    /** The purchases that have the lines of their receipt. */
    listReceipts: async () => (await listFood()).filter((entry) => entry.items.length > 0),

    /** All the expense tables of a year, and the readings of every year. What has no data yet is empty. */
    async getExpenses(year) {
      checkExpenseYear(year);
      const tables = await Promise.all(Object.keys(EXPENSE_TABLES).map(async (table) =>
        [table, (await readTable(year, table)) ?? emptyTable(table)]));
      const readings = await Promise.all(Object.keys(METERS).map(async (meter) =>
        [meter, (await storage.read(`readings/${meter}`))?.readings ?? []]));
      return { year, ...Object.fromEntries(tables), readings: Object.fromEntries(readings) };
    },

    addFood: (year, input) => updateExpenses(year, 'food', (data) => {
      const entry = { id: randomUUID(), ...validateEntry(input), items: [] };
      data.entries.push(entry);
      return entry;
    }),

    updateFood: (year, id, input) => updateExpenses(year, 'food', (data) =>
      Object.assign(find(data.entries, id, 'entryNotFound'), validateEntry(input))),

    /** Replaces the lines of the receipt of a purchase. */
    saveReceipt: (year, id, items) => updateExpenses(year, 'food', (data) =>
      Object.assign(find(data.entries, id, 'entryNotFound'), { items: validateItems(items) })),

    /**
     * Adds a purchase read from a receipt. "source" identifies the receipt, such as the id of its email: the same
     * one is never added twice. A purchase typed before, with the same amount and day and no lines, is completed
     * instead of repeated. The month (1 to 12) and year of the budget are those of the date unless they are given.
     */
    async addReceipt(input) {
      const { source, date } = input ?? {};
      if (typeof source !== 'string' || !source.trim() || source.length > 200) throw new ValidationError('invalidSource');
      if (typeof date !== 'string') throw new ValidationError('invalidDate');
      const entry = validateEntry({ ...input, month: (input.month ?? Number(date.slice(5, 7))) - 1 });
      const items = validateItems(input.items);
      if (!items.length) throw new ValidationError('invalidItems');
      if ((await listFood()).some((saved) => saved.source === source)) return { result: 'skipped' };
      const difference = sum([entry.amount, ...items.map((item) => -item.amount)]);
      return updateExpenses(input.year ?? Number(date.slice(0, 4)), 'food', (data) => {
        const typed = data.entries.find((saved) => !saved.items.length && !saved.source && saved.amount === entry.amount
          && saved.month === entry.month && (saved.date === null || saved.date === entry.date));
        if (typed) Object.assign(typed, { date: entry.date, description: typed.description || entry.description, items, source });
        else data.entries.push({ id: randomUUID(), ...entry, items, source });
        return { result: typed ? 'completed' : 'added', difference };
      });
    },

    removeFood: (year, id) => updateExpenses(year, 'food', (data) => {
      data.entries.splice(data.entries.indexOf(find(data.entries, id, 'entryNotFound')), 1);
    }),

    /** Changes the amount or the paid mark of one month (0 to 11). */
    updateBill: async (year, table, month, input) => {
      if (!BILL_TABLES.includes(table)) throw new ValidationError('notFound', 404);
      return updateExpenses(year, table, (data) => {
        data.months[month] = validateBill(input, data.months[month]);
        return data.months[month];
      });
    },

    addReading: (meter, input) => updateReadings(meter, (data) => {
      const reading = { id: randomUUID(), ...validateReading(meter, input, data.readings) };
      data.readings.push(reading);
      return reading;
    }),

    updateReading: (meter, id, input) => updateReadings(meter, (data) => Object.assign(
      find(data.readings, id, 'entryNotFound'),
      validateReading(meter, input, data.readings.filter((item) => item.id !== id)),
    )),

    removeReading: (meter, id) => updateReadings(meter, (data) => {
      data.readings.splice(data.readings.indexOf(find(data.readings, id, 'entryNotFound')), 1);
    }),

    /** The cars, and their refuels and maintenance of every year. */
    async getCar() {
      const lists = ['cars', 'refuels', 'maintenance'];
      return Object.fromEntries(await Promise.all(lists.map(async (list) => [list, await readCarList(list)])));
    },

    async addCarItem(list, input) {
      const item = { id: randomUUID(), ...(await carValidator(list))(input) };
      return updateCarList(list, (items) => {
        items.push(item);
        return item;
      });
    },

    async updateCarItem(list, id, input) {
      const values = (await carValidator(list, id))(input);
      return updateCarList(list, (items) => Object.assign(find(items, id, 'entryNotFound'), values));
    },

    /** Removes an item. A car with refuels or maintenance stays, so that they are not lost. */
    async removeCarItem(list, id) {
      await carValidator(list);
      if (list === 'cars') {
        const entries = (await Promise.all(['refuels', 'maintenance'].map(readCarList))).flat();
        if (entries.some((entry) => entry.carId === id)) throw new ValidationError('carInUse', 409);
      }
      return updateCarList(list, (items) => { items.splice(items.indexOf(find(items, id, 'entryNotFound')), 1); });
    },

    /** Every tariff of every supply. */
    async getTariffs() {
      return Object.fromEntries(await Promise.all(Object.keys(SUPPLIES).map(async (supply) =>
        [supply, (await storage.read(`tariffs/${supply}`))?.tariffs ?? []])));
    },

    addTariff: (supply, input) => updateTariffs(supply, (data) => {
      const tariff = { id: randomUUID(), ...validateTariff(supply, input, data.tariffs) };
      data.tariffs.push(tariff);
      return tariff;
    }),

    updateTariff: (supply, id, input) => updateTariffs(supply, (data) => Object.assign(
      find(data.tariffs, id, 'entryNotFound'),
      validateTariff(supply, input, data.tariffs.filter((item) => item.id !== id)),
    )),

    removeTariff: (supply, id) => updateTariffs(supply, (data) => {
      data.tariffs.splice(data.tariffs.indexOf(find(data.tariffs, id, 'entryNotFound')), 1);
    }),

    addMember: (input) => updateConfig((config) => {
      const member = { id: randomUUID(), ...validateMember(input, config.members) };
      config.members.push(member);
      return member;
    }),

    updateMember: (id, input) => updateConfig((config) => {
      const member = findMember(config, id);
      return Object.assign(member, validateMember(input, config.members.filter((item) => item.id !== id)));
    }),

    /** Removes the member; lines they owned go back to being shared. */
    removeMember: (id) => updateConfig((config) => {
      findMember(config, id);
      config.members = config.members.filter((item) => item.id !== id);
      for (const [line, owner] of Object.entries(config.owners)) {
        if (owner === id) delete config.owners[line];
      }
    }),

    /** Assigns a budget line to a member, or to the whole family with null. */
    setOwner: (line, memberId) => updateConfig((config) => {
      if (!/^(revenues|expenses):[a-z0-9-]+$/.test(line ?? '')) throw new ValidationError('invalidLine');
      if (memberId === null) {
        delete config.owners[line];
      } else {
        findMember(config, memberId);
        config.owners[line] = memberId;
      }
      return config.owners;
    }),

    /** Only what is given changes. A page without an order goes back to the normal one. */
    updatePreferences: (input) => updateConfig(({ preferences }) => {
      const { cards, ...others } = validatePreferences(input);
      Object.assign(preferences, others);
      preferences.cards = Object.fromEntries(Object.entries({ ...preferences.cards, ...cards }).filter(([, order]) => order.length > 0));
      return preferences;
    }),
  };
}
