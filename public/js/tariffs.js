// Tariffs with their periods, and the bills calculated from them. No DOM and no server code.
import { METERS, sum, withConsumption } from './budget.js';

/**
 * What is kept for each supply. Prices have no VAT. A tariff is valid from its date until the next one starts,
 * so there are never gaps or overlaps between periods. Optional prices can be empty.
 */
export const SUPPLIES = {
  water: {
    fields: ['waterDay', 'waterTier1', 'waterTier2', 'waterTier3', 'waterResource', 'sewageDay', 'sewage', 'sewageResource', 'wasteDay', 'waste', 'wasteManagement', 'vatReduced'],
    optional: ['waterTier3'],
  },
  electricity: {
    fields: ['energy', 'powerDay', 'accessDay', 'discount', 'audiovisualMonth', 'dgegMonth', 'energyTax', 'reducedKwh', 'vatReduced', 'vatNormal'],
    optional: [],
  },
  gas: {
    fields: ['energy', 'fixedDay', 'accessDay', 'discount', 'energyTax', 'subsoil', 'subsoilDay', 'kwhPerM3', 'vatReduced', 'vatNormal'],
    optional: [],
  },
};

export const PERCENT_FIELDS = ['discount', 'vatReduced', 'vatNormal'];

const DAY = 86_400_000;
const toTime = (date) => Date.parse(`${date}T00:00:00Z`);
const addDays = (date, days) => new Date(toTime(date) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((toTime(to) - toTime(from)) / DAY);
const round = (value, digits = 2) => Number(`${Math.round(Number(`${value}e${digits}`))}e-${digits}`) || 0;

/** The tariffs from the oldest to the newest, each with its last day ("to"), which is null for the newest. */
export const withPeriods = (tariffs) => tariffs
  .toSorted((a, b) => a.from.localeCompare(b.from))
  .map((tariff, index, sorted) => ({ ...tariff, to: sorted[index + 1] ? addDays(sorted[index + 1].from, -1) : null }));

/** The tariff in force on a day, from those of withPeriods(). Before the first one starts, it is the first. */
export const tariffOn = (tariffs, day) => tariffs.findLast(({ from }) => from <= day) ?? tariffs[0] ?? null;

/** The tariffs of a house. With null, those saved before there was a house. */
export const tariffsOf = (tariffs, houseId) => Object.fromEntries(Object.entries(tariffs)
  .map(([supply, list]) => [supply, list.filter((tariff) => (tariff.houseId ?? null) === houseId)]));

/** Splits the days from "from" to "to" (both included) by tariff. Null when a day has no tariff. */
function splitDays(tariffs, from, to) {
  const parts = withPeriods(tariffs)
    .filter((tariff) => tariff.from <= to && (tariff.to === null || tariff.to >= from))
    .map((tariff) => {
      const [start, end] = [tariff.from > from ? tariff.from : from, tariff.to !== null && tariff.to < to ? tariff.to : to];
      return { from: start, to: end, days: daysBetween(start, end) + 1, values: tariff.values };
    });
  return parts[0]?.from === from ? parts : null;
}

/** Spreads a quantity over the parts by their days. The last part takes what rounding leaves. */
function spread(total, parts, digits) {
  const days = parts.reduce((all, part) => all + part.days, 0);
  let left = total;
  return parts.map((part, index) => {
    const share = index === parts.length - 1 ? round(left, digits) : round((total * part.days) / days, digits);
    left -= share;
    return share;
  });
}

const WATER_TIERS = [5, 15]; // m³ per 30 days

const BILLS = {
  water(used, parts) {
    const quantities = spread(used, parts, 2);
    return parts.flatMap((part, index) => {
      const { days, values } = part;
      const quantity = quantities[index];
      const [first, second] = WATER_TIERS.map((limit) => round((limit * days) / 30));
      const tier1 = Math.min(quantity, first);
      const tier2 = Math.min(quantity, second) - tier1;
      const line = (item, amount, unit, vat = 0) => ({ part, item, quantity: round(amount), unit, price: values[item], vat, amount: round(amount * values[item], 4) });
      const tier3 = line('waterTier3', quantity - tier1 - tier2, 'm3', values.vatReduced);
      if (values.waterTier3 === null) {
        tier3.price = values.waterTier2;
        tier3.amount = round(tier3.quantity * tier3.price, 4);
      }
      return [
        line('waterDay', days, 'days', values.vatReduced),
        line('waterTier1', tier1, 'm3', values.vatReduced),
        line('waterTier2', tier2, 'm3', values.vatReduced),
        tier3,
        line('waterResource', quantity, 'm3', values.vatReduced),
        line('sewageDay', days, 'days'),
        line('sewage', quantity, 'm3'),
        line('sewageResource', quantity, 'm3'),
        line('wasteDay', days, 'days'),
        line('waste', quantity, 'm3'),
        line('wasteManagement', quantity, 'm3'),
      ];
    });
  },

  electricity(used, parts) {
    const days = parts.reduce((all, part) => all + part.days, 0);
    const quantities = spread(used, parts, 0);
    // The first kWh of each 30 days pay the reduced VAT.
    const reduced = spread(Math.min(used, round((parts.at(-1).values.reducedKwh * days) / 30, 0)), parts, 0);
    return parts.flatMap((part, index) => {
      const { values } = part;
      const line = lineMaker(part);
      const months = (part.days * 12) / 365;
      return [
        line('energy', reduced[index], 'kWh', values.vatReduced, true),
        line('energy', quantities[index] - reduced[index], 'kWh', values.vatNormal, true),
        line('powerDay', part.days, 'days', values.vatNormal, true),
        line('accessDay', part.days, 'days', values.vatNormal, true),
        line('audiovisualMonth', months, 'months', values.vatReduced),
        line('dgegMonth', months, 'months', values.vatNormal),
        line('energyTax', quantities[index], 'kWh', values.vatNormal),
      ];
    });
  },

  gas(used, parts) {
    const quantities = spread(round(used * parts.at(-1).values.kwhPerM3, 0), parts, 0);
    return parts.flatMap((part, index) => {
      const { days, values } = part;
      const line = lineMaker(part);
      return [
        line('energy', quantities[index], 'kWh', values.vatNormal, true),
        line('fixedDay', days, 'days', values.vatNormal, true),
        line('accessDay', days, 'days', values.vatReduced, true),
        line('energyTax', quantities[index], 'kWh', values.vatNormal),
        line('subsoil', quantities[index], 'kWh', values.vatNormal),
        line('subsoilDay', days, 'days', values.vatNormal),
      ];
    });
  },
};

/** Energy bills round every line to cents, before and after the discount. */
const lineMaker = ({ values, ...part }) => (item, quantity, unit, vat, discounted = false) => {
  const base = round(quantity * values[item]);
  const amount = discounted ? round(base - round((base * values.discount) / 100)) : base;
  return { part, item, quantity: round(quantity, 4), unit, price: values[item], vat, amount };
};

/**
 * Calculates the bill of one supply between two readings. The day of the first reading was already paid for,
 * so the bill starts on the day after. Null when it cannot be calculated.
 */
export function calculateBill(supply, tariffs, { from, to, used }) {
  if (used === null || used < 0 || to <= from) return null;
  const parts = splitDays(tariffs, addDays(from, 1), to);
  if (!parts) return null;
  const lines = BILLS[supply](used, parts)
    .filter((line) => line.quantity > 0)
    .map(({ part, ...line }) => ({ from: part.from, to: part.to, ...line }));
  const bases = new Map();
  for (const line of lines) bases.set(line.vat, (bases.get(line.vat) ?? 0) + line.amount);
  const vat = [...bases].filter(([rate]) => rate > 0).sort(([a], [b]) => a - b)
    .map(([rate, base]) => ({ rate, base: round(base), amount: round((round(base) * rate) / 100) }));
  const net = lines.reduce((total, line) => total + line.amount, 0);
  return { supply, days: daysBetween(from, to), lines, vat, total: round(net + vat.reduce((total, line) => total + line.amount, 0)) };
}

/**
 * The readings with their consumption and the bill expected for each. "estimate" is null when a part of it
 * cannot be calculated: no reading before, a missing value, or days without a tariff.
 */
export function withEstimates(meter, readings, tariffs) {
  const list = withConsumption(meter, readings);
  return list.map((reading, index) => {
    const before = list[index - 1];
    const bills = before
      ? Object.keys(METERS[meter].uses).map((supply) =>
        calculateBill(supply, tariffs[supply], { from: before.date, to: reading.date, used: reading.consumption[supply] }))
      : [null];
    const complete = bills.every((bill) => bill !== null);
    return { ...reading, estimate: complete ? { bills, total: sum(bills.map((bill) => bill.total)) } : null };
  });
}

/** How much each price changed from the tariff before: 0.05 is 5% more. Null when there is nothing to compare. */
export function priceChange(value, previous) {
  if (value === null || !previous) return null;
  return (value - previous) / previous;
}
