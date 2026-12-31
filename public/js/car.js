// Vehicle calculations: refuels, costs per month and parts to change. No DOM and no server code.
import { MONTHS, plain, sum } from './budget.js';

export const FUELS = ['petrol', 'diesel', 'lpg', 'electric'];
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
export function carProblem({ kind, electrification, year, fuels, lpgSince, plate, endedOn = null, endReason = null }, currentYear) {
  const has = (fuel) => fuels.includes(fuel);
  if (!Number.isInteger(year) || year < OLDEST_CAR || year > currentYear + 1) return 'invalidCarYear';
  if (has('petrol') && has('diesel')) return 'petrolAndDiesel';
  if (has('lpg') && !has('petrol') && !has('diesel')) return 'gasNeedsFuel';
  if (!['none', 'bev'].includes(electrification) && !has('petrol') && !has('diesel')) return 'hybridNeedsFuel';
  if (electrification !== 'none' && WITH_PLATE.includes(kind) && year < 1990) return 'electricTooOld';
  if (lpgSince !== null && (!Number.isInteger(lpgSince) || lpgSince < year || lpgSince > currentYear + 1)) return 'invalidLpgYear';
  if (Boolean(endedOn) !== Boolean(endReason)) return 'endIncomplete';
  if (endedOn && (Number(endedOn.slice(0, 4)) < year - 1 || Number(endedOn.slice(0, 4)) > currentYear + 1)) return 'invalidEndDate'; // a car can be sold before the year of its model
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

/** From this part of the limit on it is urgent, even before the limit. */
const URGENT = 0.95;
/** Parts that wear: change after "limit" km, and look at them after "check", a part of the limit (90% when not given). */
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

/** Why a vehicle is no longer used. It stays in the profile with its costs, so that earlier years never change. */
export const END_REASONS = ['scrapped', 'sold', 'stolen', 'other'];
/** Whether a vehicle was used in a year, until the day it left the family. */
export const isUsedIn = ({ endedOn }, year) => !endedOn || endedOn >= `${year}-01-01`;

/** How many months of a year count for the costs of some vehicles: none after the last one left the family. */
export function monthsInUse(cars, year, monthCount) {
  if (!cars.length || cars.some(({ endedOn }) => !endedOn || endedOn > `${year}-12-31`)) return monthCount;
  const last = cars.map(({ endedOn }) => endedOn).sort().at(-1);
  return last < `${year}-01-01` ? 0 : Math.min(monthCount, Number(last.slice(5, 7)));
}

/** What the registration certificate says about a vehicle that goes on the road. All of it is optional. */
export const hasRegistration = (kind) => WITH_PLATE.includes(kind);
export const CATEGORIES = ['light', 'heavy', 'motorcycle', 'moped', 'tricycle', 'quadricycle'];
export const CO2_METHODS = ['NEDC', 'WLTP', 'WMTC'];
/** The year of a vehicle: that of its registration or, when the date is not known, the one that was chosen. */
export const vehicleYear = (registration, year) => (registration?.date ? Number(registration.date.slice(0, 4)) : year);
/** The numbers of the certificate: the largest that makes sense, whether it can have decimals, and the code of the message. */
export const REGISTRATION_NUMBERS = {
  engineSize: { max: 30_000, error: 'invalidEngineSize' },
  power: { max: 2_000, decimals: true, error: 'invalidPower' },
  voltage: { max: 2_000, decimals: true, error: 'invalidVoltage' },
  grossWeight: { max: 100_000, error: 'invalidGrossWeight' },
  towingWeight: { max: 100_000, error: 'invalidTowingWeight' },
  co2: { max: 2_000, decimals: true, error: 'invalidCo2' },
};
export const emptyRegistration = () => ({
  date: null, color: '', category: null, engineSize: null, chassis: '', power: null, voltage: null, grossWeight: null, towingWeight: null,
  co2: null, co2Method: null, wankel: null,
});

/** Reads a number as it is printed, such as "60.0" or "1 234". A dash means that there is none. NaN when it is not a number. */
export function parseRegistrationNumber(name, text) {
  const plain = text.replace(/\s/g, '');
  if (/^[-–—]*$/.test(plain)) return null;
  if (REGISTRATION_NUMBERS[name].decimals) return /^\d+([.,]\d{1,2})?$/.test(plain) ? Number(plain.replace(',', '.')) : NaN;
  return /^(\d+|\d{1,3}([.,]\d{3})+)$/.test(plain) ? Number(plain.replace(/[.,]/g, '')) : NaN;
}

/** The chassis number without spaces or dashes, in capital letters. */
export const savedChassis = (text) => text.toUpperCase().replace(/[\s–—-]/g, '');

/** The first thing that is wrong in a registration certificate, as the code of a message, or null. */
export function registrationProblem(registration, currentYear) {
  const { date, chassis } = registration;
  if (date && !(Number(date.slice(0, 4)) >= OLDEST_CAR && Number(date.slice(0, 4)) <= currentYear)) return 'invalidRegistrationDate';
  if (chassis && !/^[A-Z\d]{5,20}$/.test(chassis)) return 'invalidChassis';
  const wrong = Object.entries(REGISTRATION_NUMBERS).find(([name, { max, decimals }]) => {
    const value = registration[name];
    return value !== null && !((decimals ? Number.isFinite(value) : Number.isInteger(value)) && value >= 0 && value <= max);
  });
  return wrong?.[1].error ?? null;
}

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

/**
 * Finds the maintenance of every year that has all the words, the newest first. It ignores accents, capitals and the
 * "s" of a plural, so "pneus" finds "pneu". textOf gives everything that an entry says, with the names of its parts.
 */
export function searchMaintenance(entries, text, textOf) {
  const words = plain(text).split(/\s+/).filter(Boolean).map((word) => (word.length > 3 ? word.replace(/s$/, '') : word));
  if (words.length === 0) return [];
  return entries.filter((entry) => {
    const said = plain(textOf(entry));
    return words.every((word) => said.includes(word));
  }).toSorted((a, b) => b.date.localeCompare(a.date));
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
    return { part, limit, last, used, status: levelOf(part, used, limit) };
  });
}
const checkOf = (part) => PARTS[part].check ?? 0.9;
/** How a part is after "used" km: good, warning (yellow, it is near the limit) or bad (red, it is nearer or over it). */
function levelOf(part, used, limit) {
  if (used >= limit * URGENT) return 'bad';
  return used >= limit * checkOf(part) ? 'warning' : 'good';
}

/**
 * What the vehicles in use warned about, the newest first: { id, car, part, level, date, used, limit, changedOn, isOver }. There is one
 * when a part gets to the yellow and another when it gets to the red, with the day of the entry whose km did it. "isOver" says
 * that nothing has to be done about it: the part was changed, on "changedOn", or the red came after it.
 */
export function maintenanceNotifications({ cars, refuels, maintenance }) {
  return cars.filter(({ endedOn }) => !endedOn).flatMap((car) => {
    const entries = [...refuels, ...maintenance].filter(({ carId, km }) => carId === car.id && km !== null).toSorted((a, b) => a.km - b.km || a.date.localeCompare(b.date));
    return partsOf(car).flatMap((part) => {
      const limit = car.limits[part] ?? PARTS[part].limit;
      const changes = entries.filter(({ parts }) => parts?.includes(part));
      return changes.flatMap((change, index) => {
        const next = changes[index + 1];
        const since = entries.filter(({ km }) => km >= change.km && (!next || km < next.km));
        const reached = ['warning', 'bad'].map((level) => [level, since.find(({ km }) => [level, 'bad'].includes(levelOf(part, km - change.km, limit)))]).filter(([, entry]) => entry);
        // When the same km get to both, only the red one matters.
        const shown = reached.length > 1 && reached[0][1] === reached[1][1] ? reached.slice(1) : reached;
        return shown.map(([level, entry], order) => {
          const isLast = order === shown.length - 1;
          return {
            id: `${car.id}-${part}-${change.id}-${level}`, car, part, level, limit, date: entry.date, used: (isLast ? since.at(-1).km : entry.km) - change.km,
            changedOn: next?.date ?? null, isOver: Boolean(next) || !isLast,
          };
        });
      });
    });
  }).sort((a, b) => b.date.localeCompare(a.date) || a.level.localeCompare(b.level));
}
/** Whether a notification was read: what the user said or, before that, only when there is nothing to do about it. */
export const isRead = ({ id, isOver }, answers) => answers[id] ?? isOver;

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
