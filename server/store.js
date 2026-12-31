import { randomUUID } from 'node:crypto';
import { METERS, archivableYears, closingProblem, isStarted, sum, yearTurn } from '../public/js/budget.js';
import { contributions, foodCharges, pendingBills } from '../public/js/charges.js';
import { BILL_KINDS, MEMBER_CONTRACTS, emptyBills, placeOf, slotKey } from '../public/js/household.js';
import { usualPayer } from '../public/js/members.js';
import { SUPPLIES } from '../public/js/tariffs.js';
import { closingOf } from './closing.js';
import { createQueue, edit as editDocument, find, yearlyList, yearsWith } from './documents.js';
import { createHistory } from './history.js';
import { createHousehold } from './household.js';
import { createPictures } from './pictures.js';
import {
  DEFAULT_APPLICATION, DEFAULT_BUDGET, MOST_NOTIFICATIONS, ValidationError, checkExpenseYear, validateBill, validateEntry, validateItems, validateMaintenance,
  validatePreferences, validateReading, validateRefuel, validateTariff, validateYear,
} from './schema.js';

export const TARIFFS_VERSION = 2; // version 2 added the company
const FOOD_VERSION = 4;
/** Converts purchases saved by earlier versions. Version 2 added the lines of each receipt, version 3 who paid, and version 4 the VAT of each line. */
function upgradeFood(saved) {
  if (!saved || saved.schemaVersion >= FOOD_VERSION) return saved;
  return { ...saved, schemaVersion: FOOD_VERSION, entries: saved.entries.map((entry) => ({ payerId: null, ...entry, items: (entry.items ?? []).map((item) => ({ vat: null, ...item })) })) };
}

/**
 * Everything the application can read and save. It works with any storage adapter (see storage/json-files.js).
 * Each document is kept apart, and what belongs to a year is in the folder of that year:
 *   household/<list>                     what the family has: members, properties, contracts, amounts, vehicles, charges, incomes, salaries and vacations
 *   images/<list>/<id>_<version>         the picture of a member, a property or a vehicle
 *   settings/budget                      line ownership, closed years, years in the archive and answers to the notices
 *   settings/application                 language, look and order of the cards
 *   catalog/<list>                       the companies and vehicles offered in the forms
 *   tariffs/<supply>                     the prices of water, electricity or gas, with the date each started
 *   years/<year>/overview                the overview
 *   years/<year>/food                    the purchases
 *   years/<year>/bills-<kind>            one kind of bill (water, telecom, ...), of every house or, for a phone, of every member
 *   years/<year>/readings-<kind>         the readings whose bill counts for the year
 *   years/<year>/vehicle-refuels         the refuels that count for the year
 *   years/<year>/vehicle-maintenance     the maintenance and charges that count for the year
 *   years/<year>/closing                 what was calculated when the year was closed (see closing.js)
 */
export const COSTS_VERSION = 2; // version 2 of the costs of the vehicles says who paid each one, when it was not who is in charge

/** The month of a purchase, whose number starts at zero: "2030-01". */
const monthOf = (year, month) => `${year}-${String(month + 1).padStart(2, '0')}`;

export function createStore(adapter) {
  const history = createHistory(adapter);
  const { storage } = history;
  const exclusive = createQueue();
  const edit = (key, prepare, change) => editDocument(storage, key, prepare, change);
  const yearOfMonth = (field) => (item) => Number(item[field].slice(0, 4));
  /** A closed year only shows what it had. To change it, it is opened again. */
  async function checkOpen(year) {
    if ((await storage.read('settings/budget'))?.closedYears.includes(year)) throw new ValidationError('yearClosed', 409);
  }
  const carLists = {
    refuels: yearlyList(storage, 'vehicle-refuels', yearOfMonth('month'), checkOpen, COSTS_VERSION),
    maintenance: yearlyList(storage, 'vehicle-maintenance', yearOfMonth('month'), checkOpen, COSTS_VERSION),
  };
  const readings = Object.fromEntries(Object.keys(METERS).map((kind) => [kind, yearlyList(storage, `readings-${kind}`, yearOfMonth('billMonth'), checkOpen)]));
  const carEntries = async () => (await Promise.all(Object.values(carLists).map((list) => list.all()))).flat();

  /** The bills of one kind that a house has, in any year. */
  async function hasBills(kind, houseId) {
    const years = await yearsWith(storage, new RegExp(`^bills-${kind}$`));
    const documents = await Promise.all(years.map((year) => storage.read(`years/${year}/bills-${kind}`)));
    return documents.some(({ houses }) => houses[houseId]?.months.some((month) => month.amount !== null));
  }
  const hasReadings = async (kind, houseId) => Object.hasOwn(readings, kind) && (await readings[kind].all()).some((reading) => reading.houseId === houseId);

  const pictures = createPictures(storage);
  const supplies = Object.keys(SUPPLIES);
  const tariffsIn = async (supply) => (await storage.read(`tariffs/${supply}`))?.tariffs ?? [];
  const ofHouse = (houseId) => (tariff) => (tariff.houseId ?? null) === houseId;

  const household = createHousehold(storage, exclusive, {
    async moveTariffs(from, to) {
      for (const supply of supplies) {
        if (!(await tariffsIn(supply)).some(ofHouse(from))) continue;
        await updateTariffs(supply, ({ tariffs }) => tariffs.filter(ofHouse(from)).forEach((tariff) => { tariff.houseId = to; }));
      }
    },
    async forgetMember(id) {
      const { length } = await household.getMembers();
      await updateBudget((budget) => {
        budget.owners = Object.fromEntries(Object.entries(budget.owners).filter(([, owner]) => owner !== id));
        if (!length) budget.noCar = false; // only a family with members can say it has no vehicle
      });
    },
    forgetPictures: pictures.removePictures,
    preparePicture: pictures.preparePicture,
    carEntries: async (id) => (await carEntries()).filter((entry) => entry.carId === id),
    async hasDataSince(contract, day) {
      const [placeId, first] = [placeOf(contract), day.slice(0, 7)];
      const years = (await yearsWith(storage, new RegExp(`^bills-${contract.kind}$`))).filter((year) => year >= Number(first.slice(0, 4)));
      const all = await Promise.all(years.map(async (year) => ({ year, bills: await readBills(year) })));
      return all.some(({ year, bills }) => bills[slotKey(contract.kind, placeId)]?.months.some(({ amount }, month) => amount !== null && monthOf(year, month) >= first))
        || (await readings[contract.kind].all()).some((reading) => reading.houseId === placeId && reading.billMonth >= first);
    },
    contractHasData: async (contract) => await hasBills(contract.kind, placeOf(contract)) || hasReadings(contract.kind, placeOf(contract)),
    paidAny: async (id, day = '') => (await listFood()).some((entry) => entry.payerId === id && monthOf(entry.year, entry.month) > day.slice(0, 7))
      || (await carEntries()).some((entry) => entry.payerId === id && entry.date > day),
    async pendingBills(contract) {
      const { closedYears } = await getConfig();
      const years = (await yearsWith(storage, new RegExp(`^bills-${contract.kind}$`))).filter((year) => !closedYears.includes(year));
      return pendingBills(contract, await Promise.all(years.map(async (year) => ({ year, bills: await readBills(year) }))));
    },
  });

  /** The bills of a year, by kind and house or member ("water-<house>"). */
  async function readBills(year) {
    const bills = await Promise.all(BILL_KINDS.map(async (kind) => [kind, (await storage.read(`years/${year}/bills-${kind}`))?.houses ?? {}]));
    return Object.fromEntries(bills.flatMap(([kind, places]) => Object.entries(places).map(([placeId, data]) => [slotKey(kind, placeId), data])));
  }

  /** The bills of a phone belong to a member, or to a house when they are from before. */
  async function checkPlace(kind, placeId) {
    if (MEMBER_CONTRACTS.includes(kind)) {
      const { contracts } = await household.getHousehold();
      if (contracts.some((contract) => contract.memberId && contract.kind === kind && placeOf(contract) === placeId)) return placeId;
    }
    return checkHouse(placeId);
  }

  /** Who paid a purchase. Null is as the charge of the food says and, without an answer or a charge, it is the usual member. */
  async function checkPayer(payerId, month) {
    const members = await household.getMembers();
    if (payerId === undefined) {
      const [year, number] = month.split('-').map(Number);
      return foodCharges(year, (await household.getHousehold()).charges)[number - 1] ? null : usualPayer(members);
    }
    if (payerId === null) return null;
    const { id, endedOn } = find(members, payerId, 'memberNotFound');
    if (endedOn && month > endedOn.slice(0, 7)) throw new ValidationError('memberLeft', 409);
    return id;
  }

  async function checkHouse(houseId, { required = true } = {}) {
    if (!required && (houseId ?? null) === null) return null;
    const { houses } = await household.getHousehold();
    if (!houses.length) throw new ValidationError('needHouse', 409);
    if (!houses.some((house) => house.id === houseId)) throw new ValidationError('houseNotFound', 404);
    return houseId;
  }

  const withDefaults = (defaults) => (saved) => ({ ...structuredClone(defaults), ...saved });
  const [budgetOf, applicationOf] = [withDefaults(DEFAULT_BUDGET), withDefaults(DEFAULT_APPLICATION)];
  const updateBudget = (change) => edit('settings/budget', budgetOf, change);

  /** The settings of the budget and of the application, with the members of the household. */
  async function getConfig() {
    const [budget, application, members] = await Promise.all([storage.read('settings/budget'), storage.read('settings/application'), household.getMembers()]);
    const { owners, closedYears, archivedYears, noCar, tariffsChecked, planYear, planReviewed, planSeen, notifications } = budgetOf(budget);
    const { language, theme, accent, messageTime, cards } = applicationOf(application);
    return { members, owners, closedYears, archivedYears, plan: { year: planYear, reviewed: planReviewed, seen: planSeen }, notifications, preferences: { language, theme, accent, messageTime, cards, noCar, tariffsChecked } };
  }

  /** The overview of the next year starts as the one of a year. Says whether there is one. */
  async function continueOverview(year) {
    const overview = await storage.read(`years/${year}/overview`);
    if (overview) await storage.update(`years/${year + 1}/overview`, (saved) => saved ?? validateYear({ ...overview, year: year + 1 }));
    return Boolean(overview);
  }

  const updateFood = async (year, change) => {
    checkExpenseYear(year);
    await checkOpen(year);
    return edit(`years/${year}/food`, (saved) => upgradeFood(saved) ?? { schemaVersion: FOOD_VERSION, year, entries: [] }, change);
  };
  const readFood = async (year) => upgradeFood(await storage.read(`years/${year}/food`));

  /** The years with purchases, bills or costs of a car. */
  const listExpenseYears = () => yearsWith(storage, /^(food|bills-[a-z]+|vehicle-[a-z]+)$/);

  /** Every purchase of every year, or without some years, with the budget year it belongs to. */
  async function listFood(without = []) {
    const years = (await yearsWith(storage, /^food$/)).filter((year) => !without.includes(year));
    const tables = await Promise.all(years.map(readFood));
    return tables.flatMap((table, index) => table.entries.map((entry) => ({ year: years[index], ...entry })));
  }

  const updateTariffs = async (supply, change) => {
    if (!Object.hasOwn(SUPPLIES, supply)) throw new ValidationError('notFound', 404);
    return edit(`tariffs/${supply}`, (saved) => saved ?? { schemaVersion: TARIFFS_VERSION, supply, tariffs: [] }, change);
  };
  /** A company typed by hand is offered the next time. */
  const learnSupplier = async (supply, tariff) => {
    await household.learnProvider(tariff.provider, supply);
    return tariff;
  };

  const meterList = (kind) => {
    if (!Object.hasOwn(readings, kind)) throw new ValidationError('notFound', 404);
    return readings[kind];
  };
  /** Checks a reading against the others of the same meter: one kind, in one house. */
  async function checkReading(kind, input, id) {
    const houseId = await checkHouse(input?.houseId);
    const others = (await meterList(kind).all()).filter((item) => item.houseId === houseId && item.id !== id);
    return { houseId, ...validateReading(kind, input, others) };
  }

  const carList = (list) => {
    if (!Object.hasOwn(carLists, list)) throw new ValidationError('notFound', 404);
    return carLists[list];
  };
  /** Without a payer, it is of who is in charge of the vehicle on its day. */
  async function checkCarEntry(list, input) {
    const entry = { refuels: validateRefuel, maintenance: validateMaintenance }[list](input, (await household.getHousehold()).cars);
    const payer = input.payerId ? find(await household.getMembers(), input.payerId, 'memberNotFound') : null;
    if (payer?.endedOn && entry.date > payer.endedOn) throw new ValidationError('memberLeft', 409);
    return { ...entry, payerId: payer?.id ?? null };
  }

  /** Only what exists has a picture. */
  async function checkPictured(list, id) {
    const items = list === 'members' ? await household.getMembers() : (await household.getHousehold())[list];
    if (!items?.some((item) => item.id === id)) throw new ValidationError('entryNotFound', 404);
  }

  return {
    getConfig,
    ...household,

    getPictures: pictures.getPictures,
    getPicture: pictures.getPicture,
    savePicture: (list, id, image) => exclusive(async () => {
      await checkPictured(list, id);
      return pictures.savePicture(list, id, image);
    }),
    removePicture: (list, id) => exclusive(async () => {
      await checkPictured(list, id);
      await pictures.removePictures(list, id);
    }),

    listYears: () => yearsWith(storage, /^overview$/),
    getYear: (year) => storage.read(`years/${year}/overview`),
    async saveYear(data) {
      await checkOpen(data.year);
      return storage.write(`years/${data.year}/overview`, validateYear(data));
    },

    /** Changes made inside action(keep) can be undone together, with the id that keep() returns. */
    recordChange: history.run,
    undo: (id) => exclusive(() => history.undo(id)),

    /**
     * Starts the plan of a year, when the one before is ending or is over. Its overview starts with the same lines and values;
     * one that already exists is kept as it is. What has dates, such as contracts and salaries, continues by itself.
     */
    startPlan: (year, now) => exclusive(async () => {
      const [config, years, expenseYears] = await Promise.all([getConfig(), yearsWith(storage, /^overview$/), listExpenseYears()]);
      const turn = yearTurn({ config, years, expenseYears }, now);
      if (turn?.next !== year) throw new ValidationError('planNotNow', 409);
      if (isStarted(turn)) return config.plan;
      await continueOverview(year - 1);
      history.forget();
      await updateBudget((data) => { Object.assign(data, { planYear: year, planReviewed: [], planSeen: null }); });
      return (await getConfig()).plan;
    }),

    /** Why a year cannot be closed on a date, or null. */
    async closingProblem(year, now) {
      const [config, years, expenseYears] = await Promise.all([getConfig(), yearsWith(storage, /^overview$/), listExpenseYears()]);
      return closingProblem(year, { config, years, expenseYears }, now);
    },

    /** Closes a year, and the plan of the next one: its calculated values are saved and it can no longer be changed. */
    closeYear: (year) => exclusive(async () => {
      const { closedYears, plan } = await getConfig();
      if (closedYears.includes(year)) return { closedYears };
      const hasOverview = await continueOverview(year);
      if (!hasOverview && plan.year !== year + 1 && !(await listExpenseYears()).includes(year)) throw new ValidationError('yearNotFound', 404);
      const [config, saved, tariffs, refuels, meters] = await Promise.all([
        getConfig(), household.getHousehold(), Promise.all(supplies.map(tariffsIn)), carLists.refuels.all(),
        Promise.all(Object.entries(readings).map(async ([kind, list]) => [kind, await list.all()])),
      ]);
      await storage.write(`years/${year}/closing`, closingOf(year, {
        config, household: saved, refuels,
        tariffs: Object.fromEntries(supplies.map((supply, index) => [supply, tariffs[index]])),
        readings: meters.flatMap(([kind, list]) => Object.entries(Object.groupBy(list, (reading) => reading.houseId))
          .map(([houseId, items]) => ({ key: slotKey(kind, houseId), kind, houseId, items }))),
      }));
      history.forget(); // nothing done before can change a closed year
      return updateBudget((data) => {
        data.closedYears = [...data.closedYears, year].sort();
        if (data.planYear === year + 1 && data.planReviewed.includes('tariffs')) data.tariffsChecked = year + 1;
        return { closedYears: data.closedYears };
      });
    }),

    /** Opens a closed year again. What is calculated follows the current tariffs, until it is closed once more. */
    reopenYear: (year) => exclusive(async () => {
      if (!(await getConfig()).closedYears.includes(year)) throw new ValidationError('yearNotFound', 404);
      const result = await updateBudget((data) => {
        data.closedYears = data.closedYears.filter((closed) => closed !== year);
        data.planSeen = null;
        return { closedYears: data.closedYears };
      });
      await storage.remove(`years/${year}/closing`);
      history.forget();
      return result;
    }),

    /**
     * Says which years are in the archive. It is only a mark: nothing is moved, so what is calculated with every year, such as
     * the parts of a vehicle to change, stays the same. Those years are left out of the comparisons and of the searches.
     */
    archiveYears: (input, now) => exclusive(async () => {
      const [config, years, expenseYears] = await Promise.all([getConfig(), yearsWith(storage, /^overview$/), listExpenseYears()]);
      const allowed = archivableYears({ config, years, expenseYears }, now);
      if (!Array.isArray(input) || !input.every((year) => allowed.includes(year))) throw new ValidationError('cannotArchive', 409);
      return updateBudget((data) => {
        data.archivedYears = [...new Set(input)].sort();
        return { archivedYears: data.archivedYears };
      });
    }),

    getClosing: (year) => storage.read(`years/${year}/closing`),

    listExpenseYears,

    /** The years with a folder, whatever it has. */
    listFolders: () => yearsWith(storage, /./),

    /** The purchases that have the lines of their receipt. Those in the archive are only read when they are asked for. */
    listReceipts: async ({ archive = false } = {}) => (await listFood(archive ? [] : (await getConfig()).archivedYears)).filter((entry) => entry.items.length > 0),

    /**
     * The purchases and bills of a year, and the readings of every year because consumption continues. Bills and
     * readings are grouped by kind and house ("water-<house>").
     */
    async getExpenses(year) {
      checkExpenseYear(year);
      const [food, bills, meters] = await Promise.all([
        readFood(year),
        readBills(year),
        Promise.all(Object.entries(readings).map(async ([kind, list]) => [kind, await list.all()])),
      ]);
      return {
        year,
        food: { entries: food?.entries ?? [] },
        bills,
        readings: Object.fromEntries(meters.flatMap(([kind, list]) =>
          Object.entries(Object.groupBy(list, (reading) => reading.houseId)).map(([houseId, items]) => [slotKey(kind, houseId), items]))),
      };
    },

    /** What each member had to pay in every year with bills or costs of a vehicle. A closed year keeps who paid then. */
    async getContributions() {
      const [years, { cars, charges }, { closedYears }, entries] = await Promise.all([listExpenseYears(), household.getHousehold(), getConfig(), carEntries()]);
      return Promise.all(years.map(async (year) => {
        const closing = closedYears.includes(year) ? await storage.read(`years/${year}/closing`) : null;
        return { year, ...contributions(year, { bills: await readBills(year), cars: closing?.cars ?? cars, charges: closing?.charges ?? charges, entries, food: (await readFood(year))?.entries }) };
      }));
    },

    /** A purchase can say which house it is for. Without one it counts for the first house. It can come with the lines of its receipt. */
    addFood: async (year, input) => {
      const values = { ...validateEntry(input), houseId: await checkHouse(input.houseId, { required: false }), payerId: await checkPayer(input.payerId, monthOf(year, input.month)), items: validateItems(input.items ?? []) };
      return updateFood(year, (data) => {
        const entry = { id: randomUUID(), ...values };
        data.entries.push(entry);
        return entry;
      });
    },

    updateFood: async (year, id, input) => {
      const values = { ...validateEntry(input), houseId: await checkHouse(input.houseId, { required: false }) };
      if (input.payerId !== undefined) values.payerId = await checkPayer(input.payerId, monthOf(year, values.month));
      return updateFood(year, (data) => Object.assign(find(data.entries, id), values));
    },

    /** Replaces the lines of the receipt of a purchase. */
    saveReceipt: (year, id, items) => updateFood(year, (data) =>
      Object.assign(find(data.entries, id), { items: validateItems(items) })),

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
      const payerId = await checkPayer(input.payerId, monthOf(input.year ?? date.slice(0, 4), entry.month));
      if ((await listFood()).some((saved) => saved.source === source)) return { result: 'skipped' };
      const difference = sum([entry.amount, ...items.map((item) => -item.amount)]);
      return updateFood(input.year ?? Number(date.slice(0, 4)), (data) => {
        const typed = data.entries.find((saved) => !saved.items.length && !saved.source && saved.amount === entry.amount
          && saved.month === entry.month && (saved.date === null || saved.date === entry.date));
        if (typed) Object.assign(typed, { date: entry.date, description: typed.description || entry.description, items, source });
        else data.entries.push({ id: randomUUID(), ...entry, houseId: null, payerId, items, source });
        return { result: typed ? 'completed' : 'added', difference };
      });
    },

    removeFood: (year, id) => updateFood(year, (data) => {
      data.entries.splice(data.entries.indexOf(find(data.entries, id)), 1);
    }),

    /** Changes the amount or the paid mark of one month (0 to 11) of a kind of bill of a house or a member. */
    async updateBill(year, kind, placeId, month, input) {
      if (!BILL_KINDS.includes(kind)) throw new ValidationError('notFound', 404);
      checkExpenseYear(year);
      await checkOpen(year);
      await checkPlace(kind, placeId);
      return edit(`years/${year}/bills-${kind}`, (saved) => saved ?? { schemaVersion: 1, year, houses: {} }, (data) => {
        const { months } = data.houses[placeId] ??= emptyBills();
        months[month] = validateBill(input, months[month]);
        return months[month];
      });
    },

    addReading: (kind, input) => exclusive(async () => meterList(kind).add(await checkReading(kind, input))),
    updateReading: (kind, id, input) => exclusive(async () => meterList(kind).update(id, await checkReading(kind, input, id))),
    removeReading: (kind, id) => exclusive(async () => meterList(kind).remove(id)),

    /** The cars, and their refuels and maintenance of every year. */
    async getCar() {
      const [{ cars }, refuels, maintenance] = await Promise.all([household.getHousehold(), carLists.refuels.all(), carLists.maintenance.all()]);
      return { cars, refuels, maintenance };
    },

    addCarEntry: (list, input) => exclusive(async () => carList(list).add(await checkCarEntry(list, input))),
    updateCarEntry: (list, id, input) => exclusive(async () => carList(list).update(id, await checkCarEntry(list, input))),
    removeCarEntry: (list, id) => exclusive(async () => carList(list).remove(id)),

    /** Every tariff of every supply. */
    async getTariffs() {
      return Object.fromEntries(await Promise.all(supplies.map(async (supply) => [supply, await tariffsIn(supply)])));
    },

    /** A tariff belongs to a house, and has the prices of a company. */
    async addTariff(supply, input) {
      const houseId = await checkHouse(input?.houseId);
      return learnSupplier(supply, await updateTariffs(supply, (data) => {
        const others = data.tariffs.filter(ofHouse(houseId));
        const tariff = { id: randomUUID(), houseId, ...validateTariff(supply, input, others) };
        data.tariffs.push(tariff);
        return tariff;
      }));
    },

    updateTariff: async (supply, id, input) => learnSupplier(supply, await updateTariffs(supply, (data) => {
      const tariff = find(data.tariffs, id);
      const others = data.tariffs.filter((item) => item !== tariff && ofHouse(tariff.houseId ?? null)(item));
      return Object.assign(tariff, validateTariff(supply, input, others));
    })),

    removeTariff: (supply, id) => updateTariffs(supply, (data) => {
      data.tariffs.splice(data.tariffs.indexOf(find(data.tariffs, id)), 1);
    }),

    /** Assigns a budget line to a member, or to the whole family with null. */
    setOwner: async (line, memberId) => {
      const members = await household.getMembers();
      return updateBudget((config) => {
        if (!/^(revenues|expenses):[a-z0-9-]+$/.test(line ?? '')) throw new ValidationError('invalidLine');
        if (memberId === null) delete config.owners[line];
        else config.owners[line] = find(members, memberId, 'memberNotFound').id;
        return config.owners;
      });
    },

    /** Only what is given changes. A page without an order goes back to the normal one. */
    async updatePreferences(input) {
      const { cards, ...others } = validatePreferences(input);
      if (others.noCar && !(await household.getMembers()).length) throw new ValidationError('needMember', 409);
      const part = (defaults) => Object.fromEntries(Object.entries(others).filter(([name]) => Object.hasOwn(defaults, name)));
      const [budget, application] = [part(DEFAULT_BUDGET), part(DEFAULT_APPLICATION)];
      if (Object.keys(budget).length) {
        await updateBudget((saved) => {
          const notifications = Object.entries({ ...saved.notifications, ...budget.notifications }).slice(-MOST_NOTIFICATIONS);
          Object.assign(saved, budget, { notifications: Object.fromEntries(notifications) });
        });
      }
      if (cards || Object.keys(application).length) {
        await edit('settings/application', applicationOf, (saved) => {
          Object.assign(saved, application);
          saved.cards = Object.fromEntries(Object.entries({ ...saved.cards, ...cards }).filter(([, order]) => order.length > 0));
        });
      }
      return (await getConfig()).preferences;
    },
  };
}
