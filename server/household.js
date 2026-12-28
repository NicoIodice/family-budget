// Who lives where, and what belongs to whom: members, properties, the contracts and amounts of each one, and vehicles.
// A property or a vehicle needs a member, and a contract or an amount needs a property.
import { createCatalog } from './catalog.js';
import { fuelsInYear } from '../public/js/car.js';
import { itemList } from './documents.js';
import { isHome } from '../public/js/household.js';
import { ValidationError, validateCar, validateContract, validateHouse, validateHouseAmount, validateMember } from './schema.js';

/** Where each list is kept. In the code a property is a "house" and a vehicle is a "car". */
const DOCUMENTS = { members: 'members', houses: 'properties', contracts: 'contracts', amounts: 'amounts', cars: 'vehicles' };
export const MEMBERS_VERSION = 3; // version 2 added the gender and the place in the tax return, and version 3 the tax number
export const PROPERTIES_VERSION = 3; // version 2 added the owners, the main home, the address and the tax record, and version 3 the codes of the places
export const VEHICLES_VERSION = 2; // version 2 added the registration certificate and when the vehicle left the family
const VERSIONS = { members: MEMBERS_VERSION, houses: PROPERTIES_VERSION, cars: VEHICLES_VERSION };

/** usage tells what already depends on a house or a vehicle: { carEntries(id), houseHasData(id), contractHasData(contract) }.
 * forgetMember(memberId) gives the budget lines of a removed member back to the family.
 * hasTariffs(houseId) and moveTariffs(from, to) keep the tariffs, which belong to a house. */
export function createHousehold(storage, exclusive, usage) {
  const lists = Object.fromEntries(Object.entries(DOCUMENTS).map(([list, name]) =>
    [list, itemList(storage, `household/${name}`, VERSIONS[list] ?? 1)]));
  const catalog = createCatalog(storage);
  const without = async (list, id) => (await lists[list].all()).filter((item) => item.id !== id);
  const exists = async (list, id, code) => {
    if (!(await lists[list].all()).some((item) => item.id === id)) throw new ValidationError(code, 404);
  };

  /** Checks a new item, or the new values of the item with this id. */
  const checks = {
    houses: async (input, id) => validateHouse(input, await lists.members.all(), await without('houses', id)),
    contracts: async (input, id) => validateContract(input, await lists.houses.all(), await without('contracts', id)),
    amounts: async (input, id) => validateHouseAmount(input, await lists.houses.all(), await without('amounts', id)),
    cars: async (input, id) => {
      const car = validateCar(input, await lists.members.all(), await without('cars', id));
      const entries = await usage.carEntries(id);
      if (car.endedOn && entries.some(({ date }) => date > car.endedOn)) throw new ValidationError('entriesAfterEnd', 409);
      const refuels = entries.filter((entry) => entry.fuel);
      if (refuels.some(({ fuel, date }) => !fuelsInYear(car, Number(date.slice(0, 4))).includes(fuel))) throw new ValidationError('fuelInUse', 409);
      return car;
    },
  };
  const learn = {
    contracts: ({ provider, kind }) => catalog.learnProvider(provider, kind),
    cars: ({ kind, make, model }) => catalog.learnVehicle(kind, make, model),
  };
  const checked = (list) => {
    if (!Object.hasOwn(checks, list)) throw new ValidationError('notFound', 404);
    return checks[list];
  };

  /** Refuses to remove what something else needs. */
  const inUse = {
    async houses(id) {
      const used = [...await lists.contracts.all(), ...await lists.amounts.all()].some((item) => item.houseId === id);
      if (used || await usage.houseHasData(id)) throw new ValidationError('houseInUse', 409);
      if ((await lists.houses.all()).length > 1 && await usage.hasTariffs(id)) throw new ValidationError('houseHasTariffs', 409);
    },
    async contracts(id) {
      const contracts = await lists.contracts.all();
      const contract = contracts.find((item) => item.id === id);
      const others = contracts.some((item) => item.id !== id && item.houseId === contract?.houseId && item.kind === contract.kind);
      if (contract && !others && await usage.contractHasData(contract)) throw new ValidationError('contractInUse', 409);
    },
    async amounts() {}, // the one before it is valid again
    async cars(id) {
      if ((await usage.carEntries(id)).length > 0) throw new ValidationError('carInUse', 409);
    },
  };

  return {
    getCatalog: catalog.getCatalog,
    getMembers: () => lists.members.all(),

    async getHousehold() {
      const [houses, contracts, amounts, cars] = await Promise.all(['houses', 'contracts', 'amounts', 'cars'].map((list) => lists[list].all()));
      return { houses, contracts, amounts, cars };
    },

    addHouseholdItem: (list, input) => exclusive(async () => {
      const values = await checked(list)(input);
      const item = await lists[list].add(values);
      await learn[list]?.(values);
      // Tariffs saved before there was a house are for the first one where the family lives.
      if (list === 'houses' && isHome(item)) await usage.moveTariffs(null, item.id);
      return item;
    }),

    updateHouseholdItem: (list, id, input) => exclusive(async () => {
      const check = checked(list);
      await exists(list, id, 'entryNotFound');
      const values = await check(input, id);
      const item = await lists[list].update(id, values);
      await learn[list]?.(values);
      return item;
    }),

    removeHouseholdItem: (list, id) => exclusive(async () => {
      checked(list);
      await exists(list, id, 'entryNotFound');
      await inUse[list](id);
      await lists[list].remove(id);
      if (list === 'houses') await usage.moveTariffs(id, null); // they wait for the next house
    }),

    addMember: (input) => exclusive(async () => lists.members.add(validateMember(input, await lists.members.all()))),

    updateMember: (id, input) => exclusive(async () => {
      await exists('members', id, 'memberNotFound');
      return lists.members.update(id, validateMember(input, await without('members', id)));
    }),

    /** Removes the member; lines they owned go back to being shared. Who has a house or a vehicle stays. */
    removeMember: (id) => exclusive(async () => {
      await exists('members', id, 'memberNotFound');
      const [houses, cars] = await Promise.all([lists.houses.all(), lists.cars.all()]);
      if (houses.some((house) => house.residents.includes(id) || house.owners.includes(id)) || cars.some((car) => car.ownerId === id)) throw new ValidationError('memberInUse', 409);
      await lists.members.remove(id);
      await usage.forgetMember(id);
    }),
  };
}
