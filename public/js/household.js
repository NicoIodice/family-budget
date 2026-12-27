// Houses, their contracts and the bills they give. No DOM and no server code.
import { MONTHS } from './budget.js';

/** Services with a contract. "energy" is electricity and gas from the same company, in one bill. */
export const CONTRACT_KINDS = ['energy', 'electricity', 'gas', 'water', 'telecom', 'mobile'];
/** Every kind of bill. The condominium has no contract: the house says whether it is paid. */
export const BILL_KINDS = [...CONTRACT_KINDS, 'condominium'];

/** Whether two contracts of a house would pay for the same thing. */
export function kindsClash(a, b) {
  const covers = (kind) => (kind === 'energy' ? ['electricity', 'gas'] : [kind]);
  return covers(a).some((service) => covers(b).includes(service));
}

/** Bills belong to a house and a kind, not to a company, so that a year can be compared after changing company. */
export const slotKey = (kind, houseId) => `${kind}-${houseId}`;

/** Which months of a year are between two dates. An empty date has no limit. */
export const monthsBetween = (year, { from, to }) => MONTHS.map((_, month) => {
  const text = `${year}-${String(month + 1).padStart(2, '0')}`;
  return (!from || from.slice(0, 7) <= text) && (!to || to.slice(0, 7) >= text);
});

/** A year of bills without any value. */
export const emptyBills = () => ({ months: MONTHS.map(() => ({ amount: null, paid: false })) });

const hasData = (data, key) => Boolean(data.bills[key]?.months.some((month) => month.amount !== null));

/**
 * The bills to show for a year: those with a contract in it, or with amounts in the data of the years given.
 * { key, kind, house, providers, active }, where "active" says which months have a contract.
 */
export function billSlots(year, { houses, contracts }, ...years) {
  return houses.flatMap((house) => BILL_KINDS.flatMap((kind) => {
    const key = slotKey(kind, house.id);
    const own = contracts.filter((contract) => contract.houseId === house.id && contract.kind === kind).toSorted((a, b) => a.from.localeCompare(b.from));
    const periods = kind === 'condominium' ? [house].filter((item) => item.paysCondominium) : own;
    const valid = periods.filter((period) => monthsBetween(year, period).includes(true));
    if (!valid.length && !years.some((data) => hasData(data, key))) return [];
    return [{
      key, kind, house,
      providers: kind === 'condominium' ? [] : [...new Set((valid.length ? valid : own.slice(-1)).map((contract) => contract.provider))],
      active: MONTHS.map((_, month) => valid.some((period) => monthsBetween(year, period)[month])),
    }];
  }));
}

/** The cars of the people who live in a house. */
export const carsOf = (house, cars) => cars.filter((car) => house.residents.includes(car.ownerId));

/** The house being shown: the one chosen or, when it does not exist, the first. */
export const chosenHouse = (houses, id) => houses.find((house) => house.id === id) ?? houses[0] ?? null;

/** The house a purchase is for. The first house gets those that do not say it. */
export const houseOf = (entry, houses) => entry.houseId ?? houses[0]?.id ?? null;
