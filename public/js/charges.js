// Charges: who pays each bill and each vehicle, since when, and how much each member has paid. No DOM and no server code.
import { MONTHS, sum } from './budget.js';
import { isUsedIn, powertrain } from './car.js';
import { usualPayer } from './members.js';
import { BILL_KINDS, MEMBER_CONTRACTS, amountPeriods, endPaidLoans, monthsBetween, placeOf, slotKey } from './household.js';

/** What a vehicle costs, each with someone in charge. Its place is the vehicle. */
export const VEHICLE_COSTS = ['refuels', 'maintenance'];
/** One without a motor has nothing to fill up. */
export const costsOf = (car) => VEHICLE_COSTS.filter((kind) => kind !== 'refuels' || powertrain(car));
const isOfPhone = (kind) => MEMBER_CONTRACTS.includes(kind);
/** The food is of the whole family, so its place is always the same. */
export const FOOD = Object.freeze({ kind: 'food', placeId: 'family' });
/** What a member can be in charge of, in the order of what the family has: food, properties, vehicles and phones. */
export const CHARGE_KINDS = [FOOD.kind, ...BILL_KINDS.filter((kind) => !isOfPhone(kind)), ...VEHICLE_COSTS, ...MEMBER_CONTRACTS];
const placeInOrder = ({ kind }) => (isOfPhone(kind) ? 2 : Number(VEHICLE_COSTS.includes(kind)));
/** Charges with those of properties first, then those of vehicles and those of phones. */
export const inOrder = (charges) => charges.toSorted((a, b) => placeInOrder(a) - placeInOrder(b));

export const isSameCharge = (a, b) => a.kind === b.kind && a.placeId === b.placeId;

const dayBefore = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Who paid something, from the oldest: [{ id, from, to, shares }]. A new charge ends the one before it, on the day before. */
export function chargePeriods(charges, target) {
  const own = charges.filter((charge) => isSameCharge(charge, target)).toSorted((a, b) => a.from.localeCompare(b.from));
  return own.map((charge, index) => ({ ...charge, to: own[index + 1] ? dayBefore(own[index + 1].from) : null }));
}

/** The charge valid on a day, or null. */
export const chargeOn = (charges, target, date) => chargePeriods(charges, target).findLast(({ from }) => from <= date) ?? null;

/** What is missing in the condominium that a property pays today: its "amount", or its "payer". */
export function missingCondominium({ id, paysCondominium, from, to }, { amounts, charges }, today) {
  if (!paysCondominium || (from && from > today) || (to && to < today)) return [];
  const isPaid = amountPeriods(amounts, id, 'condominium').some((period) => period.from <= today && (!period.to || period.to >= today));
  return [!isPaid && 'amount', !chargeOn(charges, { kind: 'condominium', placeId: id }, today) && 'payer'].filter(Boolean);
}

/** Whether two divisions are the same, whatever the order of the members. */
export const sameShares = (a, b) => a.length === b.length && a.every(({ memberId, percent }) => b.some((other) => other.memberId === memberId && other.percent === percent));

/** The charge of each month of a year: the one valid on its first day or, when there is none, the first that starts in it. */
export function monthlyCharges(year, periods) {
  const active = periods.map((period) => monthsBetween(year, period));
  return MONTHS.map((_, month) => {
    const first = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const valid = periods.filter((_period, index) => active[index][month]);
    return valid.find(({ from }) => !from || from <= first) ?? valid[0] ?? null;
  });
}

/** The charge of the food in each month of a year, or null. */
export const foodCharges = (year, charges) => monthlyCharges(year, chargePeriods(charges, FOOD));

/** Who pays the food. It is a charge as soon as there is a member: until someone is chosen it is of who usually pays. */
export function foodPeriods(charges, members) {
  const periods = chargePeriods(charges, FOOD);
  const payer = usualPayer(members);
  if (!payer) return periods;
  return [{ id: null, from: null, to: periods.length ? dayBefore(periods[0].from) : null, shares: [{ memberId: payer, percent: 100 }] }, ...periods];
}

/** Whether there is, in a year, the charge of the food, which comes with the first member, or of a cost of a vehicle, which comes with it. */
export const isCharged = (kind, year, { members, cars }) => (kind === FOOD.kind ? members.length > 0 : cars.some((car) => isUsedIn(car, year) && costsOf(car).includes(kind)));

/** Divides an amount by the members, in cents. What is left of the rounding goes to the last one. */
export function divide(amount, shares) {
  let left = amount;
  return shares.map(({ memberId, percent }, index) => {
    const part = index === shares.length - 1 ? left : sum([(amount * percent) / 100]);
    left = sum([left, -part]);
    return { memberId, amount: part };
  });
}

const add = (totals, id, amount) => { totals[id] = sum([totals[id] ?? 0, amount]); };

/** Who pays one cost of a vehicle: { shares }, or null. It is the member it says or, without one, who was in charge on its day. */
export function chargeOfCost({ payerId, date, month }, periods) {
  if (payerId) return { shares: [{ memberId: payerId, percent: 100 }] };
  const onDay = date && periods.findLast(({ from }) => !from || from <= date);
  return onDay || monthlyCharges(Number(month.slice(0, 4)), periods)[Number(month.slice(5)) - 1];
}

/**
 * How much of the bills and vehicles of a year each member had to pay: { members, unassigned, total, charges, missing }.
 * "charges" says it for each charge, and "missing" says where the unassigned part is: { "water-<house>", "refuels-<vehicle>", "food-family" }. The costs of a vehicle without a charge are of its owner. A purchase of food is divided as its charge, unless it says who paid it.
 */
export function contributions(year, { bills, cars, entries, charges, food = [] }) {
  const result = { members: {}, unassigned: 0, total: 0, charges: {}, missing: {} };
  const leaveOut = (key, amount) => {
    result.unassigned = sum([result.unassigned, amount]);
    add(result.missing, key, amount);
  };
  const count = (key, amount, charge) => {
    if (!amount) return;
    result.total = sum([result.total, amount]);
    if (!charge) {
      leaveOut(key, amount);
      return;
    }
    for (const part of divide(amount, charge.shares)) {
      add(result.members, part.memberId, part.amount);
      if (charge.id) add(result.charges[charge.id] ??= {}, part.memberId, part.amount);
    }
  };
  const ofFood = foodCharges(year, charges);
  for (const { amount, payerId, month } of food) {
    count(slotKey(FOOD.kind, FOOD.placeId), amount, payerId ? { shares: [{ memberId: payerId, percent: 100 }] } : ofFood[month]);
  }
  for (const [key, { months }] of Object.entries(bills)) {
    const kind = BILL_KINDS.find((name) => key.startsWith(`${name}-`));
    const placeId = key.slice(kind.length + 1);
    const valid = monthlyCharges(year, chargePeriods(charges, { kind, placeId }));
    months.forEach(({ amount }, month) => count(key, amount, valid[month]));
  }
  for (const car of cars) {
    const periods = Object.fromEntries(VEHICLE_COSTS.map((kind) => [kind, costPeriods(charges, car, kind)]));
    for (const entry of entries.filter(({ carId, month }) => carId === car.id && month.startsWith(`${year}-`))) {
      const kind = entry.fuel ? 'refuels' : 'maintenance';
      count(slotKey(kind, car.id), entry.amount, chargeOfCost(entry, periods[kind]));
    }
  }
  return result;
}

/** Everything that somebody has to pay: the food, the contracts, the rents, the home loans, the condominiums and the vehicles. isActive({ from, to }) says which ones count. */
export const chargeTargets = ({ contracts, houses, cars, amounts = [], loans = [] }, isActive) => inOrder([
  FOOD,
  ...contracts.filter(isActive).map((contract) => ({ kind: contract.kind, placeId: placeOf(contract) })),
  ...houses.filter(isActive).flatMap((house) => [house.ownership === 'rented' && 'rent', amountPeriods(endPaidLoans(amounts, loans), house.id, 'mortgage').some(isActive) && 'mortgage', house.paysCondominium && 'condominium'].filter(Boolean).map((kind) => ({ kind, placeId: house.id }))),
  ...cars.filter(({ endedOn }) => isActive({ from: null, to: endedOn })).flatMap((car) => costsOf(car).map((kind) => ({ kind, placeId: car.id }))),
]);

/** Who pays something, from the oldest. */
export const periodsOf = ({ charges, cars }, target) =>
  (VEHICLE_COSTS.includes(target.kind) ? costPeriods(charges, cars.find(({ id }) => id === target.placeId), target.kind) : chargePeriods(charges, target));

/** What a member still has in their name, or has to pay, after a day. It has to be given to someone else before they leave. */
export function chargesAfter(memberId, day, household) {
  const goesOn = ({ to }) => !to || to > day;
  const isHeld = ({ kind, placeId }) => household.contracts.some((contract) => contract.kind === kind && placeOf(contract) === placeId && goesOn(contract) && [contract.holderId, contract.memberId].includes(memberId));
  const isPaid = (target) => periodsOf(household, target).some((period) => goesOn(period) && period.shares.some((share) => share.memberId === memberId));
  const targets = new Map(chargeTargets(household, goesOn).map((target) => [slotKey(target.kind, target.placeId), target]));
  return [...targets.values()].filter((target) => isHeld(target) || isPaid(target));
}

/** Who pays a kind of cost of a vehicle. Until someone is chosen it is its owner, or who it was then when the owner changed after that. */
export function costPeriods(charges, car, kind) {
  const periods = chargePeriods(charges, { kind, placeId: car.id });
  const first = (periods.length && car.firstPayerId) || car.ownerId;
  if (!first) return periods;
  return [{ id: null, from: null, to: periods.length ? dayBefore(periods[0].from) : null, shares: [{ memberId: first, percent: 100 }] }, ...periods];
}

/**
 * The bills of a contract that need attention before it ends: those with an amount that were not paid, and the months
 * without an amount. "years" is [{ year, bills }], without the closed ones.
 */
export function pendingBills({ kind, from, to, ...contract }, years) {
  const key = slotKey(kind, placeOf(contract));
  const rows = years.flatMap(({ year, bills }) => monthsBetween(year, { from, to }).flatMap((active, month) =>
    (active && bills[key] ? [{ year, month, ...bills[key].months[month] }] : [])));
  return {
    unpaid: rows.filter(({ amount, paid }) => amount > 0 && !paid).map(({ year, month, amount }) => ({ year, month, amount })),
    empty: rows.filter(({ amount }) => amount === null).map(({ year, month }) => ({ year, month })),
  };
}
