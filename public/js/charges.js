// Charges: who pays each bill and each vehicle, since when, and how much each member has paid. No DOM and no server code.
import { MONTHS, sum } from './budget.js';
import { BILL_KINDS, monthsBetween, placeOf, slotKey } from './household.js';

/** What a member can be in charge of: every kind of bill, and a vehicle. */
export const CHARGE_KINDS = [...BILL_KINDS, 'vehicle'];

export const isSameCharge = (a, b) => a.kind === b.kind && a.placeId === b.placeId;

const dayBefore = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Who paid something, from the oldest: [{ id, from, to, shares }]. A new charge ends the one before it, on the day before. */
export function chargePeriods(charges, target) {
  const own = charges.filter((charge) => isSameCharge(charge, target)).toSorted((a, b) => a.from.localeCompare(b.from));
  return own.map((charge, index) => ({ ...charge, to: own[index + 1] ? dayBefore(own[index + 1].from) : null }));
}

/** The charge valid on a day, or null. */
export const chargeOn = (charges, target, date) => chargePeriods(charges, target).findLast(({ from }) => from <= date) ?? null;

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

/**
 * How much of the bills and vehicles of a year each member had to pay: { members, unassigned, total, charges, missing }.
 * "charges" says it for each charge, and "missing" says where the unassigned part is: { "water-<house>", "vehicle-<id>", "food" }. A vehicle without a charge belongs to its owner, and each purchase of food says who paid it.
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
  for (const { amount, payerId } of food) {
    result.total = sum([result.total, amount]);
    if (payerId) add(result.members, payerId, amount);
    else leaveOut('food', amount);
  }
  for (const [key, { months }] of Object.entries(bills)) {
    const kind = BILL_KINDS.find((name) => key.startsWith(`${name}-`));
    const placeId = key.slice(kind.length + 1);
    const valid = monthlyCharges(year, chargePeriods(charges, { kind, placeId }));
    months.forEach(({ amount }, month) => count(key, amount, valid[month]));
  }
  for (const car of cars) {
    const periods = vehiclePeriods(charges, car);
    const valid = monthlyCharges(year, periods);
    // A cost has its own day, so it is of who was in charge then.
    for (const { month, date, amount } of entries.filter((entry) => entry.carId === car.id && entry.month.startsWith(`${year}-`))) {
      const onDay = date && periods.findLast(({ from }) => !from || from <= date);
      count(slotKey('vehicle', car.id), amount, onDay || valid[Number(month.slice(5)) - 1]);
    }
  }
  return result;
}

/** Who pays a vehicle. Until someone is chosen it is its owner. */
export function vehiclePeriods(charges, car) {
  const periods = chargePeriods(charges, { kind: 'vehicle', placeId: car.id });
  if (!car.ownerId) return periods;
  return [{ id: null, from: null, to: periods.length ? dayBefore(periods[0].from) : null, shares: [{ memberId: car.ownerId, percent: 100 }] }, ...periods];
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
