// Who lives where, what belongs to whom and who pays for it: members, properties, contracts, amounts, vehicles and charges.
// A property or a vehicle needs a member, an amount needs a property, and a contract needs a property or a member.
import { createCatalog } from './catalog.js';
import { fuelsInYear } from '../public/js/car.js';
import { find, itemList } from './documents.js';
import { chargeOn, chargesAfter, isSameCharge, sameShares } from '../public/js/charges.js';
import { isHome, isSameCompany, placeOf } from '../public/js/household.js';
import { ValidationError, validateCar, validateCharge, validateContract, validateHouse, validateHouseAmount, validateMember, validatePeriod, validateShares } from './schema.js';

/** Where each list is kept. In the code a property is a "house" and a vehicle is a "car". */
const DOCUMENTS = { members: 'members', houses: 'properties', contracts: 'contracts', amounts: 'amounts', cars: 'vehicles', charges: 'charges' };
export const MEMBERS_VERSION = 4; // version 2 added the gender and the place in the tax return, version 3 the tax number, and version 4 when and why someone left
export const PROPERTIES_VERSION = 3; // version 2 added the owners, the main home, the address and the tax record, and version 3 the codes of the places
export const VEHICLES_VERSION = 3; // version 2 added the registration certificate and when the vehicle left the family, and version 3 who paid it before the owner changed
export const CONTRACTS_VERSION = 2; // version 2 added in whose name it is, the contracts of members with the name of the phone and the monthly amount, and the relation between contracts
const VERSIONS = { members: MEMBERS_VERSION, houses: PROPERTIES_VERSION, contracts: CONTRACTS_VERSION, cars: VEHICLES_VERSION };

/** usage tells what already depends on a vehicle or a contract: { carEntries(id), contractHasData(contract) }.
 * paidFood(memberId, day) says whether a member paid any food, or any after the month of a day.
 * pendingBills(contract) gives the bills that have to be paid before a contract ends.
 * forgetMember(memberId) gives the budget lines of a removed member back to the family.
 * moveTariffs(from, to) gives tariffs to another house.
 * forgetPictures(list, id) removes the picture of something that is removed.
 * preparePicture(image) checks the picture of something new, and gives what saves it. */
export function createHousehold(storage, exclusive, usage) {
  const lists = Object.fromEntries(Object.entries(DOCUMENTS).map(([list, name]) =>
    [list, itemList(storage, `household/${name}`, VERSIONS[list] ?? 1)]));
  const catalog = createCatalog(storage);
  const without = async (list, id) => (await lists[list].all()).filter((item) => item.id !== id);
  const exists = async (list, id, code) => {
    if (!(await lists[list].all()).some((item) => item.id === id)) throw new ValidationError(code, 404);
  };

  /** A contract only ends when every bill until then is paid. */
  async function checkPaid(contract) {
    if ((await usage.pendingBills(contract)).unpaid.length > 0) throw new ValidationError('unpaidBills', 409);
  }

  /** Nothing new is given to someone after the day they left the family. "until" is its last day, or null when it goes on. */
  async function checkPresent(ids, until) {
    const members = await lists.members.all();
    if (members.some(({ id, endedOn }) => endedOn && ids.includes(id) && (!until || until > endedOn))) throw new ValidationError('memberLeft', 409);
  }

  /** Contracts related to one that was removed, or that changed company, are no longer related to it. */
  async function unlink(id) {
    const contracts = await lists.contracts.all();
    const target = contracts.find((contract) => contract.id === id);
    for (const contract of contracts.filter(({ linkedTo }) => linkedTo === id)) {
      if (target?.kind !== 'telecom' || !isSameCompany(target, contract)) await lists.contracts.update(contract.id, { linkedTo: null });
    }
  }

  /** The contracts of a phone all have its name. */
  async function renamePhone({ id, kind, phone, ...contract }) {
    const others = (await lists.contracts.all()).filter((other) => other.memberId && other.id !== id && other.kind === kind && placeOf(other) === placeOf(contract) && other.phone !== phone);
    for (const other of others) await lists.contracts.update(other.id, { phone });
  }

  /** The insurance of a phone has the name of the phone, so it follows a new one. */
  async function renameInsurance(before, { kind, memberId, phone }) {
    if (before.kind !== 'mobile' || kind !== 'mobile' || before.memberId !== memberId || before.phone === phone) return;
    const insurances = (await lists.contracts.all()).filter((item) => item.kind === 'phoneinsurance' && item.memberId === memberId);
    if (insurances.some((item) => item.phone.toLowerCase() === phone.toLowerCase())) return; // another one has that name
    for (const item of insurances.filter((insurance) => insurance.phone.toLowerCase() === before.phone.toLowerCase())) await lists.contracts.update(item.id, { phone });
  }

  /** What has nothing to pay any more needs no one in charge. */
  async function dropCharges(isGone) {
    for (const charge of (await lists.charges.all()).filter(isGone)) await lists.charges.remove(charge.id);
  }

  /** Who pays from the day a contract starts, unless it stays the same. */
  async function saveShares({ kind, from, ...contract }, shares) {
    const target = { kind, placeId: placeOf(contract) };
    const charges = await lists.charges.all();
    const current = chargeOn(charges, target, from);
    if (current && sameShares(current.shares, shares)) return;
    if (current?.from === from) await lists.charges.update(current.id, { shares });
    else await lists.charges.add({ ...target, from, shares });
  }

  /** Checks everything before anything is saved. Without shares, who pays stays as it was. */
  async function addContract({ shares, ...input }, check = checks.contracts) {
    const values = await check(input);
    await checkPresent([values.holderId, values.memberId], values.to);
    const checkedShares = shares === undefined ? null : validateShares(shares, await lists.members.all());
    if (checkedShares) await checkPresent(checkedShares.map(({ memberId }) => memberId), values.from);
    return async () => {
      const contract = await lists.contracts.add(values);
      if (checkedShares) await saveShares(contract, checkedShares);
      await learn.contracts(values);
      return contract;
    };
  }

  /** A new phone can come with its insurance: { provider, amount, from }. Both are checked before anything is saved. */
  async function addPhone({ insurance, ...input }) {
    if (typeof insurance !== 'object') throw new ValidationError('invalidRequest');
    const { kind, memberId, phone, holderId, shares, from } = input;
    if (kind !== 'mobile') throw new ValidationError('invalidContract');
    const addMain = await addContract(input);
    const addInsurance = await addContract({ from, ...insurance, kind: 'phoneinsurance', memberId, phone, holderId, shares });
    const contract = await addMain();
    await addInsurance();
    return contract;
  }

  /** Checks a new item, or the new values of the item with this id. */
  const checks = {
    houses: async (input, id) => {
      const house = validateHouse(input, await lists.members.all(), await without('houses', id));
      const saved = id && find(await lists.houses.all(), id);
      await checkPresent([...house.residents, ...house.owners].filter((member) => !saved || ![...saved.residents, ...saved.owners].includes(member)), house.to);
      return house;
    },
    async contracts(input, id) {
      const [members, houses, contracts] = await Promise.all([lists.members.all(), lists.houses.all(), lists.contracts.all()]);
      const saved = contracts.find((contract) => contract.id === id);
      const contract = validateContract(input, { members, houses }, contracts.filter((other) => other !== saved), saved);
      if (saved && contract.to && contract.to !== saved.to) await checkPaid({ ...saved, to: contract.to });
      if (saved) await checkPresent([contract.holderId, contract.memberId], contract.to);
      return contract;
    },
    amounts: async (input, id) => validateHouseAmount(input, await lists.houses.all(), await without('amounts', id)),
    charges: async (input, id) => {
      const [members, houses, cars, contracts] = await Promise.all(['members', 'houses', 'cars', 'contracts'].map((list) => lists[list].all()));
      const charge = validateCharge(input, { members, houses, cars, contracts }, await without('charges', id));
      await checkPresent(charge.shares.map(({ memberId }) => memberId), charge.from);
      return charge;
    },
    cars: async (input, id) => {
      const car = validateCar(input, await lists.members.all(), await without('cars', id));
      const entries = await usage.carEntries(id);
      if (car.endedOn && entries.some(({ date }) => date > car.endedOn)) throw new ValidationError('entriesAfterEnd', 409);
      const refuels = entries.filter((entry) => entry.fuel);
      if (refuels.some(({ fuel, date }) => !fuelsInYear(car, Number(date.slice(0, 4))).includes(fuel))) throw new ValidationError('fuelInUse', 409);
      const saved = id && find(await lists.cars.all(), id);
      const changed = !saved || saved.ownerId !== car.ownerId;
      if (changed) await checkPresent([car.ownerId], car.endedOn);
      // Who paid until someone was chosen was the owner of then, and a new owner does not change it.
      const isChosen = saved && (await lists.charges.all()).some((charge) => isSameCharge(charge, { kind: 'vehicle', placeId: id }));
      return { ...car, firstPayerId: isChosen ? saved.firstPayerId ?? (changed ? saved.ownerId : null) : null };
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

  async function getHousehold() {
    const [houses, contracts, amounts, cars, charges] = await Promise.all(['houses', 'contracts', 'amounts', 'cars', 'charges'].map((list) => lists[list].all()));
    return { houses, contracts, amounts, cars, charges };
  }

  /** Refuses to remove what something else needs. */
  const inUse = {
    // A property always stays, with the date it was sold or left. Only undoing takes away one that was just added.
    async houses() { throw new ValidationError('houseStays', 409); },
    async contracts(id) {
      const contracts = await lists.contracts.all();
      const contract = contracts.find((item) => item.id === id);
      const others = contracts.some((item) => item.id !== id && item.kind === contract?.kind && placeOf(item) === placeOf(contract));
      if (contract && !others && await usage.contractHasData(contract)) throw new ValidationError('contractInUse', 409);
    },
    async amounts() {}, // the one before it is valid again
    async charges() {}, // here too
    // A vehicle with costs stays in the history, with the reason and the date it left.
    async cars(id) {
      if ((await usage.carEntries(id)).length > 0) throw new ValidationError('carInUse', 409);
    },
  };

  return {
    getCatalog: catalog.getCatalog,
    getMembers: () => lists.members.all(),

    getHousehold,

    addHouseholdItem: (list, input) => exclusive(async () => {
      if (list === 'contracts') return input?.insurance ? addPhone(input) : (await addContract(input ?? {}))();
      const values = await checked(list)(input);
      const addPicture = ['houses', 'cars'].includes(list) ? usage.preparePicture(input.picture) : null;
      const item = await lists[list].add(values);
      await addPicture?.(list, item.id);
      await learn[list]?.(values);
      // Tariffs saved before there was a house are for the first one where the family lives.
      if (list === 'houses' && isHome(item)) await usage.moveTariffs(null, item.id);
      return item;
    }),

    updateHouseholdItem: (list, id, input) => exclusive(async () => {
      const check = checked(list);
      await exists(list, id, 'entryNotFound');
      const values = await check(input, id);
      const before = list === 'contracts' && find(await lists.contracts.all(), id);
      const item = await lists[list].update(id, values);
      if (list === 'contracts') {
        await unlink(id);
        await renamePhone(item);
        await renameInsurance(before, item);
      }
      await learn[list]?.(values);
      return item;
    }),

    /** The bills to pay, or without an amount, until a contract ends. */
    getPendingBills: async (id) => usage.pendingBills({ ...find(await lists.contracts.all(), id), to: null }),

    /** Ends a contract whose bills are paid and, with "next", starts one of the same service: { provider, holderId, from, to, shares }. */
    endContract: (id, input) => exclusive(async () => {
      const contracts = await lists.contracts.all();
      const contract = find(contracts, id);
      if (!input?.to) throw new ValidationError('endDateMissing');
      const { to } = validatePeriod({ from: contract.from, to: input.to });
      if (contract.to && to > contract.to) throw new ValidationError('invalidEnd');
      await checkPaid({ ...contract, to });
      const { kind, houseId, memberId, phone } = contract;
      const others = contracts.map((other) => (other.id === id ? { ...other, to } : other));
      const places = { members: await lists.members.all(), houses: await lists.houses.all() };
      const start = input.next && await addContract({ ...input.next, kind, houseId, memberId, phone }, (next) => validateContract(next, places, others, contract));
      const ended = await lists.contracts.update(id, { to });
      return { ended, next: start ? await start() : null };
    }),

    removeHouseholdItem: (list, id) => exclusive(async () => {
      checked(list);
      await exists(list, id, 'entryNotFound');
      await inUse[list](id);
      const removed = find(await lists[list].all(), id);
      await lists[list].remove(id);
      if (list === 'cars') {
        await dropCharges(({ kind, placeId }) => kind === 'vehicle' && placeId === id);
        await usage.forgetPictures('cars', id);
      }
      if (list === 'contracts') {
        await unlink(id);
        const contracts = await lists.contracts.all();
        await dropCharges((charge) => isSameCharge(charge, { kind: removed.kind, placeId: placeOf(removed) })
          && !contracts.some((other) => other.kind === removed.kind && placeOf(other) === placeOf(removed)));
      }
    }),

    addMember: (input) => exclusive(async () => {
      const values = validateMember(input, await lists.members.all());
      const addPicture = usage.preparePicture(input.picture);
      const member = await lists.members.add(values);
      await addPicture?.('members', member.id);
      return member;
    }),

    updateMember: (id, input) => exclusive(async () => {
      const saved = find(await lists.members.all(), id, 'memberNotFound');
      const values = validateMember(input, await without('members', id));
      if (values.endedOn && values.endedOn !== saved.endedOn) {
        if (chargesAfter(id, values.endedOn, await getHousehold()).length) throw new ValidationError('memberStillInCharge', 409);
        if (await usage.paidFood(id, values.endedOn)) throw new ValidationError('paidAfterEnd', 409);
      }
      return lists.members.update(id, values);
    }),

    /** Removes the member; lines they owned go back to being shared. Who has a house or a vehicle stays. */
    removeMember: (id) => exclusive(async () => {
      await exists('members', id, 'memberNotFound');
      const { houses, cars, contracts, charges } = await getHousehold();
      if (houses.some((house) => house.residents.includes(id) || house.owners.includes(id)) || cars.some((car) => [car.ownerId, car.firstPayerId].includes(id))) throw new ValidationError('memberInUse', 409);
      if (contracts.some((contract) => contract.holderId === id || contract.memberId === id) || charges.some(({ shares }) => shares.some(({ memberId }) => memberId === id)) || await usage.paidFood(id)) {
        throw new ValidationError('memberHasCharges', 409);
      }
      await lists.members.remove(id);
      await usage.forgetMember(id);
      await usage.forgetPictures('members', id);
    }),
  };
}
