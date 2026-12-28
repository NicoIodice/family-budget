// Vehicle calculations: refuels, costs per month and parts to change. No DOM and no server code.
import { MONTHS, sum } from './budget.js';

export const FUELS = ['lpg', 'petrol', 'diesel', 'electric'];
export const FUEL_UNITS = { lpg: 'L', petrol: 'L', diesel: 'L', electric: 'kWh' };
export const OLDEST_CAR = 1950;

export const VEHICLE_KINDS = ['car', 'motorcycle', 'van', 'camper', 'boat', 'bicycle', 'scooter', 'other'];
/** Kinds with a Portuguese number plate. The others can have any registration, or none. */
const WITH_PLATE = ['car', 'motorcycle', 'van', 'camper'];
/** Kinds that never burn fuel: they have an electric motor or none. */
const LIGHT = ['bicycle', 'scooter'];
/** Kinds whose parts do not wear with the km. */
const WITHOUT_PARTS = ['boat', ...LIGHT];

/**
 * How much of the movement is electric: none, mhev (mild hybrid, the electric motor only helps), hev (hybrid that
 * charges itself), phev (hybrid with a plug), erev (electric, with an engine that only charges it) and bev (electric).
 */
export const ELECTRIFICATIONS = ['none', 'mhev', 'hev', 'phev', 'erev', 'bev'];
const WITH_PLUG = ['phev', 'erev', 'bev'];
export const electrificationsOf = (kind) => (LIGHT.includes(kind) ? ['none', 'bev'] : ELECTRIFICATIONS);

/** Whether a vehicle has to use a fuel that burns. */
export const burnsFuel = ({ kind, electrification }) => !LIGHT.includes(kind) && electrification !== 'bev';
/** Whether a vehicle can exist without any fuel, such as a bicycle or a trailer. */
export const canHaveNoFuel = ({ kind, electrification }) => electrification === 'none' && [...LIGHT, 'other'].includes(kind);

/** What can be put in a vehicle, from the fuels chosen. Electricity follows from having a plug. */
export const fuelsOf = (vehicle, chosen) => FUELS.filter((fuel) =>
  (fuel === 'electric' ? WITH_PLUG.includes(vehicle.electrification) : burnsFuel(vehicle) && chosen.includes(fuel)));

/** What moves a vehicle: its electrification or, without one, bifuel or its only fuel. Null without a motor. */
export function powertrain({ fuels, electrification = 'none' }) {
  if (electrification !== 'none') return electrification;
  return fuels.length > 1 ? 'bifuel' : fuels[0] ?? null;
}

/** What could be put in a vehicle in a year. LPG only counts from the year it was installed. */
export const fuelsInYear = (car, year) => car.fuels.filter((fuel) => fuel !== 'lpg' || !car.lpgSince || car.lpgSince <= year);

/** The formats of Portuguese plates, and the last year each was given to new cars. */
const PLATES = [[/^[A-Z]{2}\d{4}$/, 1992], [/^\d{4}[A-Z]{2}$/, 2005], [/^\d{2}[A-Z]{2}\d{2}$/, 2020], [/^[A-Z]{2}\d{2}[A-Z]{2}$/, null]];

/** Reads a plate such as "aa 00 aa". Null when it has no known format. */
export function parsePlate(text) {
  const plain = text.toUpperCase().replace(/[^A-Z\d]/g, '');
  const format = PLATES.find(([pattern]) => pattern.test(plain));
  return format ? { text: plain.match(/../g).join('-'), lastYear: format[1] } : null;
}

/** The first thing that makes no sense in a vehicle, as the code of a message, or null. */
export function carProblem({ kind, electrification, year, fuels, lpgSince, plate }, currentYear) {
  const has = (fuel) => fuels.includes(fuel);
  if (!Number.isInteger(year) || year < OLDEST_CAR || year > currentYear + 1) return 'invalidCarYear';
  if (has('petrol') && has('diesel')) return 'petrolAndDiesel';
  if (has('lpg') && !has('petrol') && !has('diesel')) return 'gasNeedsFuel';
  if (!['none', 'bev'].includes(electrification) && !has('petrol') && !has('diesel')) return 'hybridNeedsFuel';
  if (electrification !== 'none' && WITH_PLATE.includes(kind) && year < 1990) return 'electricTooOld';
  if (lpgSince !== null && (!Number.isInteger(lpgSince) || lpgSince < year || lpgSince > currentYear + 1)) return 'invalidLpgYear';
  if (!plate || !WITH_PLATE.includes(kind)) return null;
  const known = parsePlate(plate);
  if (!known) return 'invalidPlate';
  // An imported car can have a newer plate, but no car is newer than its plate.
  return known.lastYear !== null && year > known.lastYear ? 'plateTooOld' : null;
}

/** Types of cost, and whether they come every year or are upkeep. */
export const COST_TYPES = {
  iuc: 'yearly', insurance: 'yearly', inspection: 'yearly', service: 'upkeep', repair: 'upkeep', other: 'upkeep',
};

/** Parts that wear: change after "limit" km, and look at them after "check" km (90% of the limit when not given). */
export const PARTS = {
  rearTyres: { limit: 50_000 },
  frontTyres: { limit: 50_000 },
  brakes: { limit: 45_000 },
  oil: { limit: 15_000, engine: true },
  oilFilter: { limit: 25_000, engine: true },
  airFilter: { limit: 25_000 },
  lpgFilter: { limit: 14_000, fuel: 'lpg' },
  shocks: { limit: 40_000, check: 0.5 },
};

export const partsOf = (car) => (WITHOUT_PARTS.includes(car.kind) || !car.fuels.length ? [] : Object.keys(PARTS).filter((part) =>
  (!PARTS[part].fuel || car.fuels.includes(PARTS[part].fuel)) && !(PARTS[part].engine && powertrain(car) === 'bev')));

/** The plate as it is saved: in the Portuguese format or, for a boat or a bicycle, as it was typed. */
export const savedPlate = (kind, text) => (WITH_PLATE.includes(kind) && text ? parsePlate(text)?.text ?? 'invalid' : text);

const byDate = (a, b) => a.date.localeCompare(b.date) || (a.km ?? 0) - (b.km ?? 0);

/** Adds the litres, and the km since the previous refuel of the same fuel and car, which can be from an earlier year. */
export function withDistances(refuels) {
  const last = new Map();
  return refuels.toSorted(byDate).map((refuel) => {
    const key = `${refuel.carId} ${refuel.fuel}`;
    const before = last.get(key);
    last.set(key, refuel);
    return {
      ...refuel,
      distance: before ? refuel.km - before.km : null,
      litres: refuel.price ? Math.round((refuel.amount / refuel.price) * 100) / 100 : null,
    };
  });
}

export const inYear = (entries, year) => entries.filter((entry) => entry.month.startsWith(`${year}-`));

/** The entries that count for each month of a year. */
export const entriesByMonth = (entries, year) => MONTHS.map((_, month) =>
  entries.filter((entry) => entry.month === `${year}-${String(month + 1).padStart(2, '0')}`).toSorted(byDate));

/** Total per month; a month without entries is empty. */
export const totalsByMonth = (entries, year) => entriesByMonth(entries, year)
  .map((list) => (list.length ? sum(list.map((entry) => entry.amount)) : null));

/**
 * Total per month of the costs that are not fuel. In the first "monthCount" months, no entry means that nothing was
 * spent, so it is zero and counts for the average. A year without any entry stays empty.
 */
export function costTotals(entries, year, monthCount) {
  const totals = totalsByMonth(entries, year);
  if (totals.every((value) => value === null)) return totals;
  return totals.map((value, month) => (value === null && month < monthCount ? 0 : value));
}

/** The highest km written down for a car, or null. */
export function currentKm(carId, { refuels, maintenance }) {
  const all = [...refuels, ...maintenance].filter((entry) => entry.carId === carId && entry.km !== null).map((entry) => entry.km);
  return all.length ? Math.max(...all) : null;
}

/** For each part: when it was last changed, the km since then, and if it should be looked at or changed. */
export function partAlerts(car, data) {
  const now = currentKm(car.id, data);
  return partsOf(car).map((part) => {
    const limit = car.limits[part] ?? PARTS[part].limit;
    const changes = data.maintenance.filter((entry) => entry.carId === car.id && entry.km !== null && entry.parts.includes(part));
    const last = changes.toSorted((a, b) => a.km - b.km).at(-1) ?? null;
    if (!last) return { part, limit, last, used: null, status: null };
    const used = now - last.km;
    let status = 'good';
    if (used >= limit) status = 'bad';
    else if (used >= limit * (PARTS[part].check ?? 0.9)) status = 'warning';
    return { part, limit, last, used, status };
  });
}

/** Refuels, litres, cost and average price of each fuel. The average only uses refuels with a known price. */
export function fuelSummary(refuels) {
  return FUELS.map((fuel) => {
    const list = refuels.filter((refuel) => refuel.fuel === fuel);
    const priced = list.filter((refuel) => refuel.litres);
    const litres = sum(priced.map((refuel) => refuel.litres));
    return { fuel, count: list.length, litres, amount: sum(list.map((refuel) => refuel.amount)), price: litres ? sum(priced.map((refuel) => refuel.amount)) / litres : null };
  }).filter(({ count }) => count > 0);
}

/** Reads a price such as "0,924". Empty gives null. */
export function parsePrice(text) {
  const value = text.trim().replace(',', '.');
  if (!value) return null;
  if (!/^\d+(\.\d+)?$/.test(value)) throw new Error('invalidPrice');
  return Number(value);
}
