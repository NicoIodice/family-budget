// Who lives where, and what belongs to whom: members, houses, the contracts of each house, and vehicles.
// A house or a vehicle needs a member, and a contract needs a house.
import { createCatalog } from './catalog.js';
import { fuelsInYear } from '../public/js/car.js';
import { edit, itemList } from './documents.js';
import { ValidationError, validateCar, validateContract, validateHouse, validateMember } from './schema.js';

/** usage tells what already depends on a house or a vehicle: { carEntries(id), houseHasData(id), contractHasData(contract) }.
 * hasTariffs(houseId) and moveTariffs(from, to) keep the tariffs, which belong to a house. */
export function createHousehold(storage, exclusive, usage) {
  const lists = Object.fromEntries(['members', 'houses', 'contracts', 'cars'].map((name) => [name, itemList(storage, `household/${name}`)]));
  const catalog = createCatalog(storage);
  const without = async (list, id) => (await lists[list].all()).filter((item) => item.id !== id);
  const exists = async (list, id, code) => {
    if (!(await lists[list].all()).some((item) => item.id === id)) throw new ValidationError(code, 404);
  };

  /** Checks a new item, or the new values of the item with this id. */
  const checks = {
    houses: async (input, id) => validateHouse(input, await lists.members.all(), await without('houses', id)),
    contracts: async (input, id) => validateContract(input, await lists.houses.all(), await without('contracts', id)),
    cars: async (input, id) => {
      const car = validateCar(input, await lists.members.all(), await without('cars', id));
      const refuels = (await usage.carEntries(id)).filter((entry) => entry.fuel);
      if (refuels.some(({ fuel, date }) => !fuelsInYear(car, Number(date.slice(0, 4))).includes(fuel))) throw new ValidationError('fuelInUse', 409);
      return car;
    },
  };
  const learn = {
    contracts: ({ provider, kind }) => catalog.learnProvider(provider, kind),
    cars: ({ make, model }) => catalog.learnVehicle(make, model),
  };
  const checked = (list) => {
    if (!Object.hasOwn(checks, list)) throw new ValidationError('notFound', 404);
    return checks[list];
  };

  /** Refuses to remove what something else needs. */
  const inUse = {
    async houses(id) {
      if ((await lists.contracts.all()).some((contract) => contract.houseId === id) || await usage.houseHasData(id)) throw new ValidationError('houseInUse', 409);
      if ((await lists.houses.all()).length > 1 && await usage.hasTariffs(id)) throw new ValidationError('houseHasTariffs', 409);
    },
    async contracts(id) {
      const contracts = await lists.contracts.all();
      const contract = contracts.find((item) => item.id === id);
      const others = contracts.some((item) => item.id !== id && item.houseId === contract?.houseId && item.kind === contract.kind);
      if (contract && !others && await usage.contractHasData(contract)) throw new ValidationError('contractInUse', 409);
    },
    async cars(id) {
      if ((await usage.carEntries(id)).length > 0) throw new ValidationError('carInUse', 409);
    },
  };

  return {
    getCatalog: catalog.getCatalog,
    getMembers: () => lists.members.all(),

    async getHousehold() {
      const [houses, contracts, cars] = await Promise.all([lists.houses.all(), lists.contracts.all(), lists.cars.all()]);
      return { houses, contracts, cars };
    },

    addHouseholdItem: (list, input) => exclusive(async () => {
      const values = await checked(list)(input);
      const item = await lists[list].add(values);
      await learn[list]?.(values);
      // Tariffs saved before there was a house are for the first one.
      if (list === 'houses' && (await lists.houses.all()).length === 1) await usage.moveTariffs(null, item.id);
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
      if (houses.some((house) => house.residents.includes(id)) || cars.some((car) => car.ownerId === id)) throw new ValidationError('memberInUse', 409);
      await lists.members.remove(id);
      await edit(storage, 'config', (saved) => saved ?? {}, (config) => {
        config.owners = Object.fromEntries(Object.entries(config.owners ?? {}).filter(([, owner]) => owner !== id));
      });
    }),
  };
}
