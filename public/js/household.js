// Properties (called houses in the code), their contracts, what they cost, and the bills they give. No DOM and no server code.
import { METERS, MONTHS } from './budget.js';

/** Services of a house. "energy" is electricity and gas from the same company, in one bill. */
export const HOUSE_CONTRACTS = ['energy', 'electricity', 'gas', 'water', 'telecom'];
/** Services of a person, that stay the same in another house. They can be related to the contract of a house with the same company. */
export const MEMBER_CONTRACTS = ['mobile', 'phoneinsurance'];
/** Contracts that cost the same every month, so the amount can be in them. The others depend on what is used. */
export const FIXED_CONTRACTS = ['telecom', ...MEMBER_CONTRACTS];
export const CONTRACT_KINDS = [...HOUSE_CONTRACTS, ...MEMBER_CONTRACTS];
/** Every kind of bill. The rent, the home loan (mortgage) and the condominium have no contract: they follow from the house and its amounts. */
export const BILL_KINDS = [...CONTRACT_KINDS, 'rent', 'mortgage', 'condominium'];

export const PROPERTY_TYPES = ['apartment', 'villa', 'house', 'garage', 'storage', 'shop', 'land', 'other'];
/** Bought, rented from someone, or bought and rented to someone else. */
export const OWNERSHIPS = ['owned', 'rented', 'letOut'];
/** What is paid or received every month: the rent or the home loan paid, the rent received and the condominium. */
export const AMOUNT_KINDS = ['rent', 'mortgage', 'rentIncome', 'condominium'];

/** The kinds of property for the Portuguese tax office. */
export const BUILDING_TYPES = ['urban', 'rural', 'mixed'];
export const OLDEST_MATRIX_YEAR = 1900;
/** What the tax document of a property (caderneta predial) says. All of it is optional. */
export const TAX_TEXTS = { buildingId: 60, article: 20, fraction: 20, floor: 20 }; // with the longest length of each
export const TAX_VALUES = ['initialValue', 'taxValue'];
export const emptyTaxRecord = () => ({ initialValue: null, taxValue: null, buildingId: '', buildingType: null, article: '', fraction: '', floor: '', matrixYear: null });

/** Where a property is, with the longest length of each part. All of it is optional. */
export const ADDRESS_TEXTS = { street: 120, postalCode: 12, locality: 60, parish: 160, municipality: 60, district: 60, country: 60 };
export const emptyAddress = () => Object.fromEntries(Object.keys(ADDRESS_TEXTS).map((name) => [name, '']));
/** The parts of it that the tax document says, shown and filled in with it. */
export const PLACES = ['district', 'municipality', 'parish'];
export const isInPortugal = ({ country }) => /^(portugal)?$/i.test(country.trim());
/** The name of a place without the code of the tax office: "Lisboa" of "11 - Lisboa". */
export const placeName = (place) => place.replace(/^[\dA-Z]{2} - /, '');
/**
 * What can be chosen in an address: the municipalities of the district, or all when it is not one of the list, and the
 * parishes of the municipality. districts is { district: { municipality: [parish] } }, and each place has its code. An
 * option also has the name without the code, because that is what is typed.
 */
export function placeOptions(districts, { district, municipality }) {
  const option = (value, detail) => ({ value, name: placeName(value), detail });
  const known = Object.hasOwn(districts, district);
  const inside = known ? [district] : Object.keys(districts);
  const municipalities = inside.flatMap((name) => Object.keys(districts[name]).map((value) => option(value, known ? undefined : name)));
  const holders = municipality ? inside.filter((name) => Object.hasOwn(districts[name], municipality)) : [];
  return {
    districts: Object.keys(districts).map((value) => option(value)),
    municipalities: known ? municipalities : municipalities.toSorted((a, b) => a.name.localeCompare(b.name, 'pt')),
    parishes: holders.flatMap((name) => districts[name][municipality].map((value) => option(value, holders.length > 1 ? name : undefined))),
    districtOf: holders.length === 1 ? holders[0] : null, // two municipalities have the same name
  };
}

/** A Portuguese postal code is saved as 0000-000. Those of other countries stay as they are typed. */
export const savedPostalCode = (address) => (isInPortugal(address) ? address.postalCode.trim().replace(/^(\d{4})[\s-]*(\d{3})$/, '$1-$2') : address.postalCode.trim());
export const isPostalCode = (address) => !address.postalCode || !isInPortugal(address) || /^\d{4}-\d{3}$/.test(address.postalCode);

/** What a property is for the family: its main home, another one it bought, one rented to others, or one it rents. */
export function houseStatus({ ownership, mainHome }) {
  if (ownership !== 'owned') return ownership;
  return mainHome ? 'main' : 'owned';
}

/** Whether the family lives there, so it needs residents and contracts. A garage or a house rented to others does not. */
export const isHome = ({ type, ownership }) => !['garage', 'storage', 'shop', 'land', 'other'].includes(type) && ownership !== 'letOut';
/** Which amounts a house has now. */
export const amountKindsOf = ({ ownership, paysCondominium }) => [
  ownership === 'rented' ? 'rent' : 'mortgage', ownership === 'letOut' && 'rentIncome', paysCondominium && 'condominium',
].filter(Boolean);

/** The services that a contract pays for. */
export const covers = (kind) => (kind === 'energy' ? ['electricity', 'gas'] : [kind]);

/** Whether two contracts of a house would pay for the same thing. */
export function kindsClash(a, b) {
  return covers(a).some((service) => covers(b).includes(service));
}

/**
 * What the bills of a contract belong to: a house or, for a phone, a member. Another phone of the same member has a "lineId",
 * which stays the same when the company changes. Before, a phone belonged to a house, and those stay there until they end.
 */
export const placeOf = ({ houseId, lineId, memberId }) => houseId ?? lineId ?? memberId;
/**
 * The phones of a member and their insurances on a day: { phones, others }. Each line is { kind, id, phone, contract, active,
 * ended }, with the contract of that day, and a phone has its "insurance". An insurance is of the phone with the same name or,
 * when that name is of none, of the only phone in use. "others" are the insurances of no phone.
 */
export function phoneLines(contracts, memberId, day) {
  const isActive = ({ from, to }) => from <= day && (!to || to >= day);
  const linesOf = (kind) => Object.entries(Object.groupBy(contracts.filter((item) => item.memberId === memberId && item.kind === kind), placeOf)).map(([id, list]) => {
    const own = list.toSorted((a, b) => a.from.localeCompare(b.from));
    return { kind, id, phone: own.at(-1).phone, contract: own.findLast(({ from }) => from <= day) ?? own[0], active: own.some(isActive), ended: own.every(({ to }) => to && to < day) };
  });
  const isSame = (a, b) => a.phone.toLowerCase() === b.phone.toLowerCase();
  const [phones, insurances] = [linesOf('mobile'), linesOf('phoneinsurance')];
  const unnamed = insurances.filter((insurance) => !phones.some((phone) => isSame(phone, insurance)));
  const inUse = phones.filter(({ ended }) => !ended);
  const result = phones.map((phone) => ({
    ...phone, insurance: insurances.find((insurance) => isSame(phone, insurance)) ?? (inUse.length === 1 && inUse[0] === phone ? unnamed[0] : null) ?? null,
  }));
  return { phones: result, others: insurances.filter((insurance) => !result.some((phone) => phone.insurance === insurance)) };
}
export const isSameCompany = (a, b) => a.provider.trim().toLowerCase() === b.provider.trim().toLowerCase();

/**
 * The contract of electricity that goes with one of gas, or the opposite: of the same house and company, until the same
 * day. The two are then one contract, with one bill ("energy"). Those of different companies stay apart.
 */
export function energyPartner(contract, contracts) {
  const kind = { electricity: 'gas', gas: 'electricity' }[contract.kind];
  return contracts.find((other) => kind && other.kind === kind && other.houseId === contract.houseId && isSameCompany(other, contract) && (other.to || null) === (contract.to || null)) ?? null;
}

/** Bills belong to a house (or a member) and a kind, not to a company, so that a year can be compared after changing company. */
export const slotKey = (kind, placeId) => `${kind}-${placeId}`;

/** Which months of a year are between two dates. An empty date has no limit. */
export const monthsBetween = (year, { from, to }) => MONTHS.map((_, month) => {
  const text = `${year}-${String(month + 1).padStart(2, '0')}`;
  return (!from || from.slice(0, 7) <= text) && (!to || to.slice(0, 7) >= text);
});

export const dayBefore = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The amounts of one kind of a house, from the oldest, with the period of each one: { item, amount, from, to }. A new
 * amount ends the one before it, on the day before.
 */
export function amountPeriods(amounts, houseId, kind) {
  const own = amounts.filter((item) => item.houseId === houseId && item.kind === kind).toSorted((a, b) => a.from.localeCompare(b.from));
  return own.map((item, index) => {
    const ends = [item.to, own[index + 1] && dayBefore(own[index + 1].from)].filter(Boolean).sort();
    return { item, amount: item.amount, from: item.from, to: ends[0] ?? null };
  });
}

/** The period of an amount that is valid on a day or, when there is none, the last that started before it, or the first to come. */
export function amountNow(amounts, houseId, kind, day) {
  const periods = amountPeriods(amounts, houseId, kind);
  return periods.findLast(({ from }) => from <= day) ?? periods[0] ?? null;
}

/**
 * What is known of the home loan of a house: { entries, debt, paidOff, paidOn }. Each entry says what was owed after a
 * day, and what was repaid then. Without a day, it was paid before what is kept here.
 */
export function loanOf(loans, houseId) {
  const entries = loans.filter((item) => item.houseId === houseId).toSorted((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  const { debt = null, date = null } = entries.at(-1) ?? {};
  return { entries, debt, paidOff: debt === 0, paidOn: debt === 0 ? date : null };
}

/** The amounts, where those of a home loan end on the day it was paid off. */
export const endPaidLoans = (amounts, loans) => amounts.flatMap((item) => {
  const { paidOff, paidOn } = loanOf(loans, item.houseId);
  if (item.kind !== 'mortgage' || !paidOff) return [item];
  if (!paidOn) return item.to ? [item] : [];
  return item.from > paidOn ? [] : [{ ...item, to: item.to && item.to < paidOn ? item.to : paidOn }];
});

/** The last of the 12 months that start on a date. */
export function yearAfter(date) {
  const [year, month, day] = date.split('-').map(Number);
  return dayBefore(new Date(Date.UTC(year + 1, month - 1, day)).toISOString().slice(0, 10));
}

/** The period of each month of a year: the one valid on its first day or, when there is none, the first that starts in it. */
function monthlyPeriods(year, periods) {
  const active = periods.map((period) => monthsBetween(year, period));
  return MONTHS.map((_, month) => {
    const first = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const valid = periods.filter((_period, index) => active[index][month]);
    return valid.find(({ from }) => from <= first) ?? valid[0] ?? null;
  });
}
export const expectedAmounts = (year, periods) => monthlyPeriods(year, periods).map((period) => period?.amount ?? null);

/** The last day to pay in each month of a year, or null. A month without that day ends before. */
export const dueDates = (year, periods) => monthlyPeriods(year, periods).map((period, month) => {
  if (!period?.item.dueDay) return null;
  const day = Math.min(period.item.dueDay, new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  return [year, month + 1, day].map((part) => String(part).padStart(2, '0')).join('-');
});

/** A year of bills without any value. */
export const emptyBills = () => ({ months: MONTHS.map(() => ({ amount: null, paid: false })) });

const hasData = (data, key) => Boolean(data.bills[key]?.months.some((month) => month.amount !== null));

/**
 * The bills to show for a year: those with a contract in it, or with amounts in the data of the years given.
 * { key, kind, placeId, house, member, providers, active, expected }, with the house or the member (and the name of the phone) it belongs to, where "active" says which months have a contract, and "expected"
 * the amount defined for each month, of a rent, a condominium or a contract that always costs the same. A condominium also has "due", the last day to pay each month.
 */
export function billSlots(year, { houses, contracts, amounts: saved = [], loans = [], members = [] }, ...years) {
  const amounts = endPaidLoans(saved, loans);
  const ofHouses = houses.flatMap((house) => BILL_KINDS.flatMap((kind) => {
    const key = slotKey(kind, house.id);
    const own = contracts.filter((contract) => contract.houseId === house.id && contract.kind === kind).toSorted((a, b) => a.from.localeCompare(b.from));
    const defined = amountPeriods(amounts, house.id, kind);
    const periods = {
      condominium: house.paysCondominium ? defined : [], // only while there is an amount
      // After the house is bought, only the rents that ended count.
      mortgage: defined,
      rent: defined.filter(({ to }) => house.ownership === 'rented' || to),
    }[kind] ?? own;
    // Nothing is paid after a house is left or sold. The rent also needs the house to be there already.
    const inUse = monthsBetween(year, kind === 'rent' ? house : { to: house.to });
    const valid = periods.filter((period) => monthsBetween(year, period).some((active, month) => active && inUse[month]));
    if (!valid.length && !years.some((data) => hasData(data, key))) return [];
    const active = MONTHS.map((_, month) => inUse[month] && valid.some((period) => monthsBetween(year, period)[month]));
    return [{
      key, kind, placeId: house.id, house, member: null, active,
      expected: expectedAmounts(year, FIXED_CONTRACTS.includes(kind) ? own : defined).map((amount, month) => (active[month] ? amount : null)),
      ...(kind === 'condominium' && { due: dueDates(year, defined).map((date, month) => (active[month] ? date : null)) }),
      providers: !CONTRACT_KINDS.includes(kind) ? [] : [...new Set((valid.length ? valid : own.slice(-1)).map((contract) => contract.provider))],
    }];
  }));
  /** The contract of the house that a phone is related to, as "telecom-<house>". An insurance goes with its phone. */
  const partOf = (member, kind, placeId, latest) => {
    const phone = kind === 'phoneinsurance' && phoneLines(contracts, member.id, `${year}-12-31`).phones.find(({ insurance }) => insurance?.id === placeId);
    const { linkedTo } = phone ? phone.contract : latest;
    const line = linkedTo && contracts.find(({ id }) => id === linkedTo);
    return line ? slotKey(line.kind, line.houseId) : null;
  };
  const linesOf = (member, kind) => Object.entries(Object.groupBy(contracts.filter((contract) => contract.memberId === member.id && contract.kind === kind), placeOf));
  const ofMembers = members.flatMap((member) => MEMBER_CONTRACTS.flatMap((kind) => linesOf(member, kind).flatMap(([placeId, line]) => {
    const key = slotKey(kind, placeId);
    const own = line.toSorted((a, b) => a.from.localeCompare(b.from));
    const valid = own.filter((contract) => monthsBetween(year, contract).includes(true));
    if (!valid.length && !years.some((data) => hasData(data, key))) return [];
    return [{
      key, kind, placeId, house: null, member, phone: own.at(-1).phone, partOf: partOf(member, kind, placeId, (valid.length ? valid : own).at(-1)),
      active: MONTHS.map((_, month) => valid.some((contract) => monthsBetween(year, contract)[month])),
      expected: expectedAmounts(year, own),
      providers: [...new Set((valid.length ? valid : own.slice(-1)).map((contract) => contract.provider))],
    }];
  })));
  return [...ofHouses, ...ofMembers];
}

/**
 * The bills of a year, where a month without an amount has the one defined in the profile (rents, home loans, condominiums,
 * TV and internet, and phones): it is due even before it is written. What was written always counts. planned[key][month] is true for those
 * that are only defined.
 */
export function withDefined(data, slots) {
  const planned = {};
  const bills = { ...data.bills };
  for (const { key, expected } of slots) {
    const { months, ...bill } = bills[key] ?? emptyBills();
    planned[key] = months.map(({ amount }, month) => amount === null && expected[month] !== null);
    bills[key] = { ...bill, months: months.map((item, month) => (planned[key][month] ? { ...item, amount: expected[month] } : item)) };
  }
  return { data: { ...data, bills }, planned };
}

/** The rent received from each house in a year, as lines of revenue: { id, house, values }. It stops when the house is sold. */
export const rentIncomeLines = (year, { houses, amounts = [] }) => houses.flatMap((house) => {
  const owned = monthsBetween(year, { to: house.to });
  const values = expectedAmounts(year, amountPeriods(amounts, house.id, 'rentIncome')).map((amount, month) => (owned[month] ? amount : null));
  return values.some((value) => value !== null) ? [{ id: `rent-${house.id}`, house, values }] : [];
});

const isCurrent = (today) => ({ from, to }) => (!from || from <= today) && (!to || to >= today);

/** The supplies of a house that need tariffs today: those with a contract and a meter. */
const suppliesOf = (house, contracts, today) => [...new Set(contracts
  .filter((contract) => contract.houseId === house.id && Object.hasOwn(METERS, contract.kind) && isCurrent(today)(contract))
  .flatMap(({ kind }) => Object.keys(METERS[kind].uses)))];

const tariffsFor = (tariffs, supply, house) => tariffs[supply].filter((tariff) => tariff.houseId === house.id);

/** The company that sells water, electricity or gas to a house on a day, by its contracts. Null without one. */
export const supplierOf = (contracts, houseId, supply, day) =>
  contracts.find((contract) => contract.houseId === houseId && covers(contract.kind).includes(supply) && isCurrent(day)(contract))?.provider ?? null;
/** Prices are of a company: those of the one before do not count for the next. Before, the company was not kept. */
const hasPricesOf = (own, provider) => own.some((tariff) => !tariff.provider || isSameCompany(tariff, { provider }));

const notSold = (houses, today) => houses.filter(({ to }) => !to || to >= today);
/** The homes without any contract today. */
export const homesWithoutContracts = ({ houses, contracts }, today) =>
  notSold(houses, today).filter((house) => isHome(house) && !contracts.some((contract) => contract.houseId === house.id && isCurrent(today)(contract)));
/** The tariffs that the contracts of today need and do not exist: [{ houseId, supply, provider }]. */
export const missingTariffs = ({ houses, contracts, tariffs }, today) => notSold(houses, today).flatMap((house) =>
  suppliesOf(house, contracts, today).map((supply) => ({ houseId: house.id, supply, provider: supplierOf(contracts, house.id, supply, today) }))
    .filter(({ supply, provider }) => !hasPricesOf(tariffsFor(tariffs, supply, house), provider)));

/**
 * What must exist before the bills can be checked, in the order it is added: members, houses, cars, contracts and
 * tariffs. A family without a car says so ("noCar"), which needs members. Tariffs saved before there was a house wait for
 * the first one.
 */
export function missingSetup({ members, houses, contracts, cars, tariffs, noCar }, today) {
  const current = notSold(houses, today);
  const missing = {
    members: !members.length,
    houses: !current.length,
    cars: !cars.length && !(noCar && members.length),
    contracts: homesWithoutContracts({ houses, contracts }, today).length > 0,
    tariffs: current.length
      ? missingTariffs({ houses, contracts, tariffs }, today).length > 0
      : Object.values(tariffs).every((list) => !list.length),
  };
  return Object.keys(missing).filter((name) => missing[name]);
}

/** The supplies in use whose tariffs are all from before a year, so the prices may have changed. */
export function oldTariffs(year, { houses, contracts, tariffs }, today) {
  return Object.keys(tariffs).filter((supply) => houses.filter(isCurrent(today)).some((house) => {
    const own = tariffsFor(tariffs, supply, house);
    return suppliesOf(house, contracts, today).includes(supply) && own.length > 0 && own.every(({ from }) => from < `${year}-01-01`);
  }));
}

/** The months of a year in which each house, rented or owned, has no contract for a service. Its bills are not checked then. */
export const servicesWithout = (year, { houses, contracts }) => houses.filter(isHome).flatMap((house) => {
  const lived = monthsBetween(year, house);
  return HOUSE_CONTRACTS.filter((kind) => kind !== 'energy').map((service) => {
    const own = contracts.filter((contract) => contract.houseId === house.id && covers(contract.kind).includes(service)).map((contract) => monthsBetween(year, contract));
    return { house, service, months: MONTHS.map((_, month) => month).filter((month) => lived[month] && !own.some((active) => active[month])) };
  }).filter(({ months }) => months.length > 0);
});

/** The cars of the people who live in a house. */
export const carsOf = (house, cars) => cars.filter((car) => house.residents.includes(car.ownerId));

/** The first house where the family lives or, without one, the first of all. */
export const mainHouse = (houses) => houses.find(isHome) ?? houses[0] ?? null;

/** The house being shown: the one chosen or, when it does not exist, the main one. */
export const chosenHouse = (houses, id) => houses.find((house) => house.id === id) ?? mainHouse(houses);

/** The main house among those the family had in a month (0 to 11), so that a new home follows one that was sold. */
export const mainHouseIn = (houses, year, month) => mainHouse(houses.filter((house) => isHome(house) && monthsBetween(year, house)[month])) ?? mainHouse(houses);

/** The house a purchase of a year is for. The main house of its month gets those that do not say it. */
export const houseOf = (entry, houses, year) => entry.houseId ?? mainHouseIn(houses, year, entry.month)?.id ?? null;
