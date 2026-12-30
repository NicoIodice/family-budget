// Who lives where, what belongs to whom and who pays for it: members, properties, contracts, amounts, vehicles, charges, incomes, salaries and vacations.
// A property or a vehicle needs a member, an amount needs a property, and a contract needs a property or a member.
import { createCatalog } from './catalog.js';
import { fuelsInYear } from '../public/js/car.js';
import { find, itemList } from './documents.js';
import { VEHICLE_COSTS, chargeOn, chargesAfter, costsOf, isSameCharge, periodsOf, sameShares } from '../public/js/charges.js';
import { dayBefore, energyPartner, isHome, isSameCompany, placeOf } from '../public/js/household.js';
import { relativesToUpdate } from '../public/js/members.js';
import { LONE_OCCUPATIONS, OCCUPATIONS, salaryPeriods } from '../public/js/work.js';
import { ValidationError, validateAbsence, validateCar, validateCharge, validateContract, validateDate, validateHouse, validateHouseAmount, validateIncome, validateLoan, validateMember, validatePeriod, validateSalary, validateShares } from './schema.js';

/** Where each list is kept. In the code a property is a "house" and a vehicle is a "car". */
const DOCUMENTS = { members: 'members', houses: 'properties', contracts: 'contracts', amounts: 'amounts', loans: 'loans', cars: 'vehicles', charges: 'charges', incomes: 'incomes', salaries: 'salaries', absences: 'absences' };
export const MEMBERS_VERSION = 7; // version 2 added the gender and the place in the tax return, version 3 the tax number, version 4 when and why someone left, version 5 what they live on, version 6 the civil status and the relatives, and version 7 the first name, the last name and the nickname
export const PROPERTIES_VERSION = 4; // version 2 added the owners, the main home, the address and the tax record, version 3 the codes of the places, and version 4 what it cost
export const VEHICLES_VERSION = 3; // version 2 added the registration certificate and when the vehicle left the family, and version 3 who paid it before the owner changed
export const CONTRACTS_VERSION = 2; // version 2 added in whose name it is, the contracts of members with the name of the phone and the monthly amount, and the relation between contracts
export const CHARGES_VERSION = 2; // version 2 keeps the refuels and the maintenance of a vehicle apart
export const AMOUNTS_VERSION = 2; // version 2 added the last day of the month to pay the condominium
const VERSIONS = { amounts: AMOUNTS_VERSION, charges: CHARGES_VERSION, members: MEMBERS_VERSION, houses: PROPERTIES_VERSION, contracts: CONTRACTS_VERSION, cars: VEHICLES_VERSION };

/** usage tells what already depends on a vehicle or a contract: { carEntries(id), contractHasData(contract) }.
 * paidAny(memberId, day) says whether a member paid any food or cost of a vehicle, or any after the month of a day.
 * pendingBills(contract) gives the bills that have to be paid before a contract ends.
 * hasDataSince(contract, day) says whether it has bills or readings in the month of a day or later.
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

  /** Who pays something from a day on, checked. Without shares, it stays as it was. */
  async function checkShares(shares, from) {
    if (!shares) return null;
    const checked = validateShares(shares, await lists.members.all());
    await checkPresent(checked.map(({ memberId }) => memberId), from);
    return checked;
  }

  /** Who pays from the day a contract or an amount starts, unless it stays the same. "before" is what it was, when it is changed. */
  async function saveShares({ kind, from, ...contract }, shares, before) {
    const target = { kind, placeId: placeOf(contract) };
    const charges = await lists.charges.all();
    const start = before && before.from !== from && charges.find((charge) => isSameCharge(charge, target) && charge.from === before.from);
    if (start && !charges.some((charge) => isSameCharge(charge, target) && charge.from === from)) { // it starts on another day
      await lists.charges.update(start.id, { from, shares });
      return;
    }
    const current = chargeOn(charges, target, from);
    if (current && sameShares(current.shares, shares)) return;
    if (current?.from === from) await lists.charges.update(current.id, { shares });
    else await lists.charges.add({ ...target, from, shares });
  }

  /** From a day on, what the last owner of a vehicle paid of it is of the new one. What someone else pays stays. */
  async function giveCosts(before, car, from) {
    const isMoved = ({ shares } = { shares: [] }) => (before.ownerId ? sameShares(shares, [{ memberId: before.ownerId, percent: 100 }]) : !shares.length);
    const shares = [{ memberId: car.ownerId, percent: 100 }];
    const charges = await lists.charges.all();
    for (const kind of costsOf(car)) {
      const periods = periodsOf({ charges, cars: [before] }, { kind, placeId: car.id });
      const current = periods.findLast((period) => !period.from || period.from <= from);
      if (isMoved(current)) {
        if (current?.id && current.from === from) await lists.charges.update(current.id, { shares });
        else await lists.charges.add({ kind, placeId: car.id, from, shares });
      }
      for (const later of periods.filter((period) => period.from > from && isMoved(period))) await lists.charges.update(later.id, { shares });
    }
  }

  /**
   * Electricity and gas of the same company become one contract on the day both are valid. The one that started before
   * keeps the time until then. Gives what joins them after the contract is saved, or nothing when it has no partner.
   */
  async function prepareJoin(contract, id) {
    const partner = energyPartner(contract, await without('contracts', id));
    if (!partner) return null;
    const start = [contract.from, partner.from].sort()[1];
    for (const item of [contract, partner]) {
      if (await usage.hasDataSince(item, start)) throw new ValidationError('separateBills', 409);
    }
    return async (id) => {
      const saved = find(await lists.contracts.all(), id);
      const [first, last] = partner.from <= saved.from ? [partner, saved] : [saved, partner];
      const charges = await lists.charges.all();
      const shares = [saved, partner].map(({ kind }) => chargeOn(charges, { kind, placeId: placeOf(saved) }, start)?.shares).find((item) => item?.length);
      if (first.from === last.from) await lists.contracts.remove(first.id);
      else await lists.contracts.update(first.id, { to: dayBefore(last.from) });
      const joint = await lists.contracts.update(last.id, { kind: 'energy', holderId: saved.holderId, provider: saved.provider });
      if (shares) await saveShares(joint, shares);
      const left = await lists.contracts.all();
      await dropCharges((charge) => [saved, partner].some(({ kind }) => isSameCharge(charge, { kind, placeId: placeOf(saved) })
        && !left.some((other) => other.kind === kind && placeOf(other) === placeOf(saved))));
      await learn.contracts(joint);
      return joint;
    };
  }

  /** Checks everything before anything is saved. Without shares, who pays stays as it was. */
  async function addContract({ shares, ...input }, check = checks.contracts) {
    const values = await check(input);
    await checkPresent([values.holderId, values.memberId], values.to);
    const checkedShares = await checkShares(shares, values.from);
    const join = await prepareJoin(values);
    return async () => {
      const contract = await lists.contracts.add(values);
      if (checkedShares) await saveShares(contract, checkedShares);
      await learn.contracts(values);
      return join ? join(contract.id) : contract;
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

  /**
   * The condominium can come with the property: { id, amount, dueDay, from, to, shares }. With the id of an amount it corrects
   * it, unless it starts later: then it is a new one, and the one before stays. It is checked before anything is saved.
   */
  async function prepareCondominium(input, house, houseId = null) {
    if (!input || !house.paysCondominium) return null;
    const own = (await lists.amounts.all()).filter((item) => item.houseId === houseId && item.kind === 'condominium');
    const { houseId: _, ...values } = validateHouseAmount({ ...input, houseId: 'new', kind: 'condominium' }, [{ id: 'new' }], []);
    const saved = input.id ? { ...find(own, input.id) } : null;
    const before = saved && values.from <= saved.from ? saved : undefined; // what is corrected
    if (own.some(({ id, from }) => id !== before?.id && from === values.from)) throw new ValidationError('duplicateCondominium', 409);
    const shares = await checkShares(input.shares, values.from);
    return async (id) => {
      const amount = before ? await lists.amounts.update(before.id, values) : await lists.amounts.add({ houseId: id, ...values });
      if (shares) await saveShares(amount, shares, before);
    };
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
    loans: async (input, id) => validateLoan(input, await lists.houses.all(), await without('loans', id)),
    incomes: async (input, id) => {
      const income = validateIncome(input, await lists.members.all(), await without('incomes', id));
      await checkPresent([income.memberId], income.from);
      return income;
    },
    salaries: async (input, id) => {
      const salary = validateSalary(input, await lists.members.all(), await without('salaries', id));
      await checkPresent([salary.memberId], salary.from);
      return salary;
    },
    absences: async (input, id) => validateAbsence(input, await lists.members.all(), await without('absences', id)),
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
      const isChosen = saved && (await lists.charges.all()).some(({ kind, placeId }) => VEHICLE_COSTS.includes(kind) && placeId === id);
      const from = saved && changed ? validateDate(input.chargesFrom) : null;
      if (!from && (!isChosen || (changed && input.chargesFrom === null))) return { ...car, firstPayerId: null }; // it was always theirs
      return { ...car, firstPayerId: saved.firstPayerId ?? (changed ? saved.ownerId : null) };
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
    const names = Object.keys(DOCUMENTS).filter((list) => list !== 'members');
    const all = await Promise.all(names.map((list) => lists[list].all()));
    return Object.fromEntries(names.map((list, index) => [list, all[index]]));
  }

  /** A relation is of both sides: what changed in one member changes in the others. */
  async function shareRelatives(member) {
    for (const { id, ...values } of relativesToUpdate(member, await without('members', member.id))) await lists.members.update(id, values);
  }

  /** Who has a salary is an employee, even when that was not said before. */
  async function markEmployee(id) {
    const member = find(await lists.members.all(), id);
    if (member.occupations.includes('employee')) return;
    await lists.members.update(id, { occupations: OCCUPATIONS.filter((item) => item === 'employee' || (member.occupations.includes(item) && !LONE_OCCUPATIONS.includes(item))) });
  }

  /** What has someone who pays it. A rent that is received has not. */
  const isPaid = (list, { kind }) => list === 'contracts' || (list === 'amounts' && kind !== 'rentIncome');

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
    async loans() {}, // here too
    async charges() {},
    async incomes() {},
    async salaries() {}, // the one before it is valid again
    async absences() {},
    // A vehicle with costs stays in the history, with the reason and the date it left.
    async cars(id) {
      if ((await usage.carEntries(id)).length > 0) throw new ValidationError('carInUse', 409);
    },
  };

  return {
    getCatalog: catalog.getCatalog,
    learnProvider: (name, kind) => exclusive(() => catalog.learnProvider(name, kind)),
    getMembers: () => lists.members.all(),

    getHousehold,

    addHouseholdItem: (list, input) => exclusive(async () => {
      if (list === 'contracts') return input?.insurance ? addPhone(input) : (await addContract(input ?? {}))();
      const values = await checked(list)(input);
      const addPicture = ['houses', 'cars'].includes(list) ? usage.preparePicture(input.picture) : null;
      const shares = isPaid(list, values) ? await checkShares(input.shares, values.from) : null;
      const addCondominium = list === 'houses' ? await prepareCondominium(input.condominium, values) : null;
      const item = await lists[list].add(values);
      await addCondominium?.(item.id);
      if (shares) await saveShares(item, shares);
      await addPicture?.(list, item.id);
      await learn[list]?.(values);
      if (list === 'salaries') await markEmployee(item.memberId);
      // Tariffs saved before there was a house are for the first one where the family lives.
      if (list === 'houses' && isHome(item)) await usage.moveTariffs(null, item.id);
      return item;
    }),

    updateHouseholdItem: (list, id, input) => exclusive(async () => {
      const check = checked(list);
      await exists(list, id, 'entryNotFound');
      const values = await check(input, id);
      const before = { ...find(await lists[list].all(), id) };
      const shares = isPaid(list, values) ? await checkShares(input.shares, values.from) : null;
      const saveCondominium = list === 'houses' ? await prepareCondominium(input.condominium, values, id) : null;
      const join = list === 'contracts' ? await prepareJoin(values, id) : null;
      const item = await lists[list].update(id, values);
      await saveCondominium?.(id);
      if (shares) await saveShares(item, shares, before);
      if (list === 'cars' && before.ownerId !== item.ownerId && input.chargesFrom) await giveCosts(before, item, validateDate(input.chargesFrom));
      if (list === 'contracts') {
        await unlink(id);
        await renamePhone(item);
        await renameInsurance(before, item);
      }
      await learn[list]?.(values);
      return join ? join(id) : item;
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
        await dropCharges(({ kind, placeId }) => VEHICLE_COSTS.includes(kind) && placeId === id);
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
      // The salary can come with the member. It is checked before anything is saved.
      const { memberId: _, ...salary } = input.salary ? validateSalary({ ...input.salary, memberId: 'new' }, [{ id: 'new' }], []) : {};
      const addPicture = usage.preparePicture(input.picture);
      const member = await lists.members.add(values);
      await shareRelatives(member);
      if (input.salary) {
        await lists.salaries.add({ memberId: member.id, ...salary });
        await markEmployee(member.id);
      }
      await addPicture?.('members', member.id);
      return member;
    }),

    updateMember: (id, input) => exclusive(async () => {
      const saved = find(await lists.members.all(), id, 'memberNotFound');
      const { occupations, socialSecurity, civilStatus, relatives } = saved;
      const values = validateMember({ occupations, socialSecurity, civilStatus, relatives, ...input }, await without('members', id), id, saved);
      if (occupations.includes('employee') && !values.occupations.includes('employee')
        && salaryPeriods(await lists.salaries.all(), id).at(-1)?.to === null) throw new ValidationError('salaryStillOpen', 409);
      if (values.endedOn && values.endedOn !== saved.endedOn) {
        if (chargesAfter(id, values.endedOn, await getHousehold()).length) throw new ValidationError('memberStillInCharge', 409);
        if (await usage.paidAny(id, values.endedOn)) throw new ValidationError('paidAfterEnd', 409);
      }
      await shareRelatives({ id, ...values });
      return lists.members.update(id, values);
    }),

    /** Removes the member; lines they owned go back to being shared. Who has a house or a vehicle stays. */
    removeMember: (id) => exclusive(async () => {
      await exists('members', id, 'memberNotFound');
      const { houses, cars, contracts, charges, incomes, salaries } = await getHousehold();
      if (houses.some((house) => house.residents.includes(id) || house.owners.includes(id)) || cars.some((car) => [car.ownerId, car.firstPayerId].includes(id))) throw new ValidationError('memberInUse', 409);
      if (contracts.some((contract) => contract.holderId === id || contract.memberId === id) || charges.some(({ shares }) => shares.some(({ memberId }) => memberId === id)) || await usage.paidAny(id)) {
        throw new ValidationError('memberHasCharges', 409);
      }
      if ([...incomes, ...salaries].some(({ memberId }) => memberId === id)) throw new ValidationError('memberHasIncomes', 409);
      await shareRelatives({ id, relatives: [] });
      await lists.members.remove(id);
      for (const item of (await lists.absences.all()).filter(({ memberId }) => memberId === id)) await lists.absences.remove(item.id);
      await usage.forgetMember(id);
      await usage.forgetPictures('members', id);
    }),
  };
}
