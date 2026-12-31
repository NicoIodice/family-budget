import { randomUUID } from 'node:crypto';
import { METERS, PLAN_STEPS, UNITS, sum } from '../public/js/budget.js';
import {
  CATEGORIES, CO2_METHODS, COST_TYPES, END_REASONS, FUELS, PARTS, REGISTRATION_NUMBERS, VEHICLE_KINDS, canHaveNoFuel, carProblem, electrificationsOf, emptyRegistration, fuelsInYear,
  fuelsOf, hasRegistration, registrationProblem, savedChassis, savedPlate, vehicleYear,
} from '../public/js/car.js';
import { CHARGE_KINDS, FOOD } from '../public/js/charges.js';
import {
  ADDRESS_TEXTS, AMOUNT_KINDS, BUILDING_TYPES, HOUSE_CONTRACTS, MEMBER_CONTRACTS, OLDEST_MATRIX_YEAR, OWNERSHIPS, PROPERTY_TYPES, TAX_TEXTS, TAX_VALUES, emptyTaxRecord, isHome, isPostalCode, isSameCompany, kindsClash, placeOf, savedPostalCode,
} from '../public/js/household.js';
import { INCOME_KINDS, isSameIncome } from '../public/js/incomes.js';
import { TAX_SITUATIONS } from '../public/js/irs.js';
import { LONE_OCCUPATIONS, OCCUPATIONS } from '../public/js/work.js';
import { CIVIL_STATUSES, COUPLE_STATUS, GENDERS, INVERSE_RELATIONS, MEMBER_END_REASONS, TAX_ROLES, UNIQUE_TAX_ROLES, coupleOf, isNif, savedNif, shownName, splitName } from '../public/js/members.js';
import { PERCENT_FIELDS, SUPPLIES } from '../public/js/tariffs.js';

/** How the budget is managed: who each line belongs to, the closed years, those in the archive, and what was answered to the notices. */
export const DEFAULT_BUDGET = Object.freeze({ schemaVersion: 1, owners: {}, closedYears: [], archivedYears: [], noCar: false, tariffsChecked: null, planYear: null, planReviewed: [], planSeen: null, notifications: {} });
/** The oldest answers are forgotten. */
export const MOST_NOTIFICATIONS = 1000;
/** How the application looks. */
export const DEFAULT_APPLICATION = Object.freeze({ schemaVersion: 1, language: 'pt-PT', theme: 'system', accent: 'teal', messageTime: 5, cards: {} });

const PREFERENCE_VALUES = {
  language: ['pt-PT', 'en'],
  theme: ['light', 'dark', 'system'],
  accent: ['teal', 'blue', 'violet', 'rose'],
  messageTime: [3, 5, 10, 20, 0], // seconds, and 0 is until it is closed
};

/** An error caused by the request; `code` is translated by the interface. */
export class ValidationError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** What the others are to a member, and the civil status, which is that of the couple when there is one. The id is null for a new member. */
function validateRelatives({ civilStatus = null, relatives = [] }, endedOn, others, id) {
  const status = civilStatus || null;
  if (status && !CIVIL_STATUSES.includes(status)) throw new ValidationError('invalidRequest');
  if (!Array.isArray(relatives) || new Set(relatives.map((item) => item?.memberId)).size !== relatives.length
    || !relatives.every((item) => Object.hasOwn(INVERSE_RELATIONS, item?.relation ?? '') && others.some((other) => other.id === item.memberId))) throw new ValidationError('invalidRequest');
  const values = relatives.map(({ memberId, relation }) => ({ memberId, relation }));
  const couple = coupleOf({ relatives: values, endedOn }, others);
  if (!couple) return { civilStatus: status, relatives: values };
  if (coupleOf({ relatives: values.filter((item) => item !== couple) }, others)) throw new ValidationError('oneCouple');
  const theirs = coupleOf(others.find((other) => other.id === couple.memberId), others.filter((other) => other.id !== id));
  if (theirs) throw new ValidationError('alreadyCouple', 409);
  return { civilStatus: COUPLE_STATUS[couple.relation], relatives: values };
}

export function validateMember(input, others = [], id = null, saved = null) {
  // Who sends only one name, such as the import of a workbook, has it divided.
  const given = input?.firstName === undefined ? splitName(input?.name) : input;
  const [firstName, lastName, nickname] = [given.firstName, given.lastName, input?.nickname].map((text) => (typeof text === 'string' ? text.trim() : ''));
  if (!firstName || [firstName, lastName, nickname].some((text) => text.length > 40)) throw new ValidationError('invalidName');
  // Who was saved before the last name was asked for can still be changed in other parts of the page.
  if (input.firstName !== undefined && !lastName && (!saved || saved.lastName)) throw new ValidationError('invalidLastName');
  const name = shownName({ firstName, lastName, nickname });
  if (others.some((other) => other.name.toLowerCase() === name.toLowerCase())) {
    throw new ValidationError('duplicateName', 409);
  }
  const [gender, taxRole] = [input.gender || null, input.taxRole || null];
  if ((gender && !GENDERS.includes(gender)) || (taxRole && !TAX_ROLES.includes(taxRole))) throw new ValidationError('invalidRequest');
  const [endedOn, endReason] = [validateDate(input.endedOn), input.endReason || null];
  if (endReason && !MEMBER_END_REASONS.includes(endReason)) throw new ValidationError('invalidRequest');
  if (Boolean(endedOn) !== Boolean(endReason)) throw new ValidationError('memberEndIncomplete');
  // Who left does not take the place of who is in the family.
  if (!endedOn && UNIQUE_TAX_ROLES.includes(taxRole) && others.some((other) => !other.endedOn && other.taxRole === taxRole)) throw new ValidationError('duplicateTaxRole', 409);
  const nif = typeof input.nif === 'string' ? savedNif(input.nif) : null;
  if (nif && !isNif(nif)) throw new ValidationError('invalidNif');
  if (nif && others.some((other) => other.nif === nif)) throw new ValidationError('duplicateNif', 409);
  const [occupations, socialSecurity] = [input.occupations ?? [], input.socialSecurity ?? null];
  if (!Array.isArray(occupations) || !occupations.every((item) => OCCUPATIONS.includes(item)) || ![null, true, false].includes(socialSecurity)) throw new ValidationError('invalidRequest');
  if (occupations.length > 1 && occupations.some((item) => LONE_OCCUPATIONS.includes(item))) throw new ValidationError('loneOccupation');
  // The main one is always the first.
  return { name, firstName, lastName, nickname, nif, gender, taxRole, occupations: OCCUPATIONS.filter((item) => occupations.includes(item)), socialSecurity, ...validateRelatives(input, endedOn, others, id), endedOn, endReason };
}

/** The order of the cards of each page: { page: [card, ...] }. */
const isCardOrder = (value) => isObject(value) && Object.entries(value).every(([page, cards]) =>
  /^[a-z]{1,20}$/.test(page) && Array.isArray(cards) && cards.length <= 60 && new Set(cards).size === cards.length &&
  cards.every((card) => typeof card === 'string' && /^[\w-]{1,60}$/.test(card)));

export function validatePreferences(input) {
  if (!isObject(input)) throw new ValidationError('invalidPreferences');
  for (const [key, value] of Object.entries(input)) {
    if (key === 'cards' && isCardOrder(value)) continue;
    if (key === 'noCar' && typeof value === 'boolean') continue; // the family has no car
    if (key === 'tariffsChecked' && Number.isInteger(value)) continue; // the last year whose tariffs were confirmed
    if (key === 'planReviewed' && Array.isArray(value) && value.every((step) => PLAN_STEPS.includes(step))) continue; // what was confirmed for the new year
    if (key === 'notifications' && isObject(value) && Object.entries(value).length <= MOST_NOTIFICATIONS
      && Object.entries(value).every(([id, read]) => /^[\w-]{1,160}$/.test(id) && typeof read === 'boolean')) continue; // those marked as read or as not read
    if (key === 'planSeen' && typeof value === 'string' && /^\d{4}-[a-z-]{1,20}$/.test(value)) continue; // the last notice of the new year that was dismissed
    if (!Object.hasOwn(PREFERENCE_VALUES, key) || !PREFERENCE_VALUES[key].includes(value)) {
      throw new ValidationError('invalidPreferences');
    }
  }
  return input;
}

export function validateYear(data) {
  const validLine = (line) =>
    /^[a-z0-9-]+$/.test(line?.id ?? '') &&
    typeof line.name === 'string' &&
    Array.isArray(line.values) &&
    line.values.length === 12 &&
    line.values.every((value) => value === null || Number.isFinite(value));
  const validList = (lines) =>
    Array.isArray(lines) && lines.every(validLine) && new Set(lines.map((line) => line.id)).size === lines.length;
  if (!Number.isInteger(data?.year) || !validList(data.revenues) || !validList(data.expenses)) {
    throw new ValidationError('invalidYear');
  }
  return data;
}

export function checkExpenseYear(year) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new ValidationError('yearNotFound', 404);
  return year;
}

function validateAmount(value) {
  if (!Number.isFinite(value) || Math.abs(value) > 1_000_000) throw new ValidationError('invalidAmount');
  return Math.round(value * 100) / 100;
}

export function validateDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  // Comparing the text refuses dates such as 31 February, which JavaScript would move to March.
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ValidationError('invalidDate');
  }
  return value;
}

/** One purchase. The month is the budget month, which can differ from the date of the receipt. */
export function validateEntry(input) {
  if (!isObject(input) || !Number.isInteger(input.month) || input.month < 0 || input.month > 11) {
    throw new ValidationError('invalidMonth');
  }
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > 80) throw new ValidationError('invalidDescription');
  return { month: input.month, amount: validateAmount(input.amount), date: validateDate(input.date), description };
}

/** The lines of a receipt. Only the name and the amount are needed; discounts are lines with a negative amount. */
export function validateItems(input) {
  if (!Array.isArray(input) || input.length > 500) throw new ValidationError('invalidItems');
  const optional = (value) => value === null || value === undefined;
  return input.map((item) => {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    if (!name || name.length > 120) throw new ValidationError('invalidItems');
    const quantity = item.quantity ?? null;
    if (quantity !== null && !(Number.isFinite(quantity) && quantity > 0 && quantity <= 100_000)) throw new ValidationError('invalidItems');
    const unit = item.unit ?? 'un';
    if (!UNITS.includes(unit)) throw new ValidationError('invalidItems');
    const vat = item.vat ?? null; // in percentage, and already in the price and in the amount
    if (vat !== null && !(Number.isFinite(vat) && vat >= 0 && vat <= 100)) throw new ValidationError('invalidItems');
    return { name, quantity, unit, price: optional(item.price) ? null : validateAmount(item.price), vat, amount: validateAmount(item.amount) };
  });
}

/** One month of a bill. Fields that are not sent keep their value; without an amount nothing can be paid. */
export function validateBill(input, current) {
  if (!isObject(input)) throw new ValidationError('invalidAmount');
  const next = { ...current };
  if (Object.hasOwn(input, 'amount')) {
    next.amount = input.amount === null ? null : validateAmount(input.amount);
    if (next.amount === null) next.paid = false;
  }
  if (Object.hasOwn(input, 'paid')) {
    if (typeof input.paid !== 'boolean' || (input.paid && next.amount === null)) throw new ValidationError('amountMissing');
    next.paid = input.paid;
  }
  return next;
}

/** The prices of a company for one supply, from a date on. Only one tariff can start on a date. */
export function validateTariff(supply, input, others) {
  if (!isObject(input) || !isObject(input.values)) throw new ValidationError('invalidTariff');
  const from = validateDate(input.from);
  if (!from) throw new ValidationError('invalidDate');
  if (others.some((other) => other.from === from)) throw new ValidationError('duplicateTariff', 409);
  const provider = validateText(input.provider, 100, 'invalidProvider', { required: true });
  const { fields, optional } = SUPPLIES[supply];
  const values = Object.fromEntries(fields.map((field) => {
    const value = input.values[field] ?? null;
    const maximum = PERCENT_FIELDS.includes(field) ? 100 : 10_000;
    if (value === null ? !optional.includes(field) : !(Number.isFinite(value) && value >= 0 && value <= maximum)) {
      throw new ValidationError('invalidTariff');
    }
    return [field, value];
  }));
  return { from, provider, values };
}

function validateText(value, maximum, code, { required = false } = {}) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > maximum || (required && !text)) throw new ValidationError(code);
  return text;
}

function validateMonth(value) {
  if (typeof value !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(value)) throw new ValidationError('invalidMonth');
  return value;
}

function validateKm(value) {
  if (!Number.isInteger(value) || value < 0 || value > 5_000_000) throw new ValidationError('invalidKm');
  return value;
}

/** A property, with who lives there. "from" and "to" say when; condominium is paid between them. The end of one that was bought is its sale. */
function validateTaxRecord(input = {}) {
  if (!isObject(input)) throw new ValidationError('invalidHouse');
  const record = { ...emptyTaxRecord(), buildingType: input.buildingType || null, matrixYear: input.matrixYear ?? null };
  if (record.buildingType && !BUILDING_TYPES.includes(record.buildingType)) throw new ValidationError('invalidRequest');
  const { matrixYear } = record;
  if (matrixYear !== null && !(Number.isInteger(matrixYear) && matrixYear >= OLDEST_MATRIX_YEAR && matrixYear <= new Date().getFullYear())) throw new ValidationError('invalidMatrixYear');
  for (const [name, maximum] of Object.entries(TAX_TEXTS)) record[name] = validateText(input[name], maximum, 'invalidText');
  for (const name of TAX_VALUES) record[name] = validateEuros(input[name], 'invalidPropertyValue');
  return record;
}

/** A large amount, which can be unknown. */
function validateEuros(value, code) {
  if (value === null || value === undefined) return null;
  if (!(Number.isFinite(value) && value >= 0 && value <= 100_000_000)) throw new ValidationError(code);
  return Math.round(value * 100) / 100;
}

function validateAddress(input = {}) {
  if (!isObject(input)) throw new ValidationError('invalidHouse');
  const address = Object.fromEntries(Object.entries(ADDRESS_TEXTS).map(([name, maximum]) => [name, validateText(input[name], maximum, 'invalidText')]));
  address.postalCode = savedPostalCode(address);
  if (!isPostalCode(address)) throw new ValidationError('invalidPostalCode');
  return address;
}

export function validateHouse(input, members, others) {
  if (!isObject(input)) throw new ValidationError('invalidHouse');
  if (!members.length) throw new ValidationError('needMember', 409);
  const name = validateText(input.name, 60, 'invalidHouse', { required: true });
  if (others.some((other) => other.name.toLowerCase() === name.toLowerCase())) throw new ValidationError('duplicateHouse', 409);
  const { type, ownership, paysCondominium } = input;
  if (!PROPERTY_TYPES.includes(type)) throw new ValidationError('propertyTypeMissing');
  if (!OWNERSHIPS.includes(ownership) || typeof paysCondominium !== 'boolean') throw new ValidationError('invalidHouse');
  const owners = ownership === 'rented' ? [] : input.owners ?? []; // a landlord is not of the family
  if (!Array.isArray(owners)) throw new ValidationError('invalidHouse');
  const residents = ownership === 'letOut' ? [] : input.residents ?? [];
  if (!Array.isArray(residents) || (!residents.length && isHome(input))) throw new ValidationError('residentMissing');
  if ([...residents, ...owners].some((id) => !members.some((member) => member.id === id))) throw new ValidationError('memberNotFound', 404);
  const description = validateText(input.description, 200, 'invalidText');
  return {
    name, description, type, ownership, paysCondominium, purchasePrice: ownership === 'rented' ? null : validateEuros(input.purchasePrice, 'invalidPropertyValue'), mainHome: isHome(input) && input.mainHome === true, residents: [...new Set(residents)], owners: [...new Set(owners)], ...validatePeriod(input),
    address: validateAddress(input.address), taxRecord: validateTaxRecord(input.taxRecord),
  };
}

/** What was owed of the home loan of a house after a day, and what was repaid then. Only a loan that is paid can have no day. */
export function validateLoan(input, houses, others) {
  if (!isObject(input)) throw new ValidationError('invalidRequest');
  const house = houses.find(({ id }) => id === input.houseId);
  if (!house) throw new ValidationError('houseNotFound', 404);
  if (house.ownership === 'rented') throw new ValidationError('invalidRequest');
  const [debt, repaid, date] = [validateEuros(input.debt, 'invalidDebt'), validateEuros(input.repaid, 'invalidDebt'), validateDate(input.date)];
  if (debt === null) throw new ValidationError('invalidDebt');
  const own = others.filter(({ houseId }) => houseId === house.id);
  if (!date && (debt > 0 || own.length > 0)) throw new ValidationError('repaymentDate');
  if (own.some((other) => other.date === date)) throw new ValidationError('duplicateRepayment', 409);
  const before = own.filter((other) => (other.date ?? '') < (date ?? '')).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')).at(-1);
  if (before && repaid > before.debt) throw new ValidationError('repaidTooMuch');
  return { houseId: house.id, date, debt, repaid };
}

/** What a member receives every month from a month on, or only once. Only one monthly amount of the same income can start in a month. */
export function validateIncome(input, members, others) {
  if (!isObject(input)) throw new ValidationError('invalidRequest');
  if (!members.length) throw new ValidationError('needMember', 409);
  if (!members.some(({ id }) => id === input.memberId)) throw new ValidationError('memberNotFound', 404);
  if (!INCOME_KINDS.includes(input.kind) || typeof input.once !== 'boolean') throw new ValidationError('invalidRequest');
  const amount = validateAmount(input.amount);
  if (amount <= 0) throw new ValidationError('invalidAmount');
  const from = validateMonth(input.from);
  const to = input.once || !input.to ? null : validateMonth(input.to);
  if (to && to < from) throw new ValidationError('invalidPeriod');
  const income = { memberId: input.memberId, kind: input.kind, name: validateText(input.name, 60, 'invalidText'), amount, once: input.once, from, to };
  if (!income.once && others.some((other) => !other.once && other.from === from && isSameIncome(other, income))) throw new ValidationError('duplicateIncome', 409);
  return income;
}

const isMonthNumber = (month) => Number.isInteger(month) && month >= 1 && month <= 12;

/**
 * What a company pays a member from a payslip on. "base" is the gross amount of a month, with the discounts: the social security
 * in percentage, the situation and the dependants that give the tax in the official tables, and others in euros.
 * What is not received is null: the meal allowance of a day, each bonus with the month of its payslip (1 to 12; without an amount
 * it is the same as the salary) and the prize, an amount or a percentage of the year, in equal parts, one in each of its months.
 * Carnival and the holiday of the municipality ("06-24") are only for who has them.
 */
export function validateSalary(input, members, others) {
  if (!isObject(input)) throw new ValidationError('invalidRequest');
  if (!members.some(({ id }) => id === input.memberId)) throw new ValidationError('memberNotFound', 404);
  const isMissing = (value) => value === null || value === undefined;
  const amountOf = (value, code) => {
    if (isMissing(value)) return null;
    if (!Number.isFinite(value) || value <= 0 || value > 1_000_000) throw new ValidationError(code);
    return Math.round(value * 100) / 100;
  };
  const percentOf = (value, code) => {
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new ValidationError(code);
    return value;
  };
  const base = amountOf(input.base, 'invalidBase');
  if (base === null) throw new ValidationError('invalidBase');
  const bonusOf = (bonus, code) => {
    if (isMissing(bonus)) return null;
    if (!isObject(bonus)) throw new ValidationError('invalidRequest');
    if (!isMonthNumber(bonus.month)) throw new ValidationError(`${code}Month`);
    return { amount: amountOf(bonus.amount, code), month: bonus.month };
  };
  const prizeOf = (prize) => {
    if (isMissing(prize)) return null;
    if (!isObject(prize) || !Array.isArray(prize.months) || typeof prize.social !== 'boolean') throw new ValidationError('invalidRequest');
    const [percent, amount] = [amountOf(prize.percent, 'invalidPrize'), amountOf(prize.amount, 'invalidPrize')];
    if ((percent === null) === (amount === null) || percent > 1000) throw new ValidationError('invalidPrize');
    if (!prize.months.length || !prize.months.every(isMonthNumber) || new Set(prize.months).size < prize.months.length) throw new ValidationError('invalidPrizeMonth');
    return { percent, amount, social: prize.social, months: prize.months.toSorted((one, other) => one - other) };
  };
  const { taxSituation, dependants, carnival, payDay } = input;
  if (!TAX_SITUATIONS.includes(taxSituation) || !Number.isInteger(dependants) || dependants < 0 || dependants > 20 || typeof carnival !== 'boolean') throw new ValidationError('invalidRequest');
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31) throw new ValidationError('invalidRequest');
  const municipalHoliday = input.municipalHoliday || null;
  if (municipalHoliday) {
    try {
      validateDate(`2030-${municipalHoliday}`); // the 29th of February does not exist in every year
    } catch {
      throw new ValidationError('invalidMunicipalHoliday');
    }
  }
  const [from, to] = [validateMonth(input.from), input.to ? validateMonth(input.to) : null];
  if (to && to < from) throw new ValidationError('invalidPeriod');
  if (others.some((other) => other.memberId === input.memberId && other.from === from)) throw new ValidationError('duplicateSalary', 409);
  return {
    memberId: input.memberId, employer: validateText(input.employer, 60, 'invalidText'), base,
    socialSecurity: percentOf(input.socialSecurity, 'invalidSocialSecurityRate'), taxSituation, dependants,
    deductions: amountOf(input.deductions, 'invalidDeductions'),
    mealRate: amountOf(input.mealRate, 'invalidMealRate'), holidayBonus: bonusOf(input.holidayBonus, 'invalidHolidayBonus'), christmasBonus: bonusOf(input.christmasBonus, 'invalidChristmasBonus'),
    prize: prizeOf(input.prize), carnival, municipalHoliday, payDay, from, to,
  };
}

/** The vacations of a member in a year, as periods. In those days there is no meal allowance. */
export function validateAbsence(input, members, others) {
  if (!isObject(input) || !Number.isInteger(input.year) || !Array.isArray(input.periods) || input.periods.length > 60) throw new ValidationError('invalidRequest');
  const { memberId, year } = input;
  if (!members.some(({ id }) => id === memberId)) throw new ValidationError('memberNotFound', 404);
  if (others.some((other) => other.memberId === memberId && other.year === year)) throw new ValidationError('invalidRequest', 409);
  const periods = input.periods.map((period) => {
    const from = validateDate(period?.from);
    const to = validateDate(period?.to) ?? from;
    if (!from || to < from || [from, to].some((date) => !date.startsWith(`${year}-`))) throw new ValidationError('invalidVacation');
    return { from, to };
  });
  return { memberId, year, periods: periods.sort((a, b) => a.from.localeCompare(b.from)) };
}

/** A rent or a condominium from a date on. The next one of the same house ends it, so only one can start on a date. */
export function validateHouseAmount(input, houses, others) {
  if (!isObject(input)) throw new ValidationError('invalidRequest');
  if (!houses.length) throw new ValidationError('needHouse', 409);
  if (!houses.some((house) => house.id === input.houseId)) throw new ValidationError('houseNotFound', 404);
  const { houseId, kind } = input;
  if (!AMOUNT_KINDS.includes(kind)) throw new ValidationError('invalidRequest');
  const amount = validateAmount(input.amount);
  if (amount <= 0) throw new ValidationError('invalidAmount');
  const period = validatePeriod(input);
  if (!period.from) throw new ValidationError('invalidDate');
  if (others.some((other) => other.houseId === houseId && other.kind === kind && other.from === period.from)) throw new ValidationError('duplicateAmount', 409);
  const dueDay = kind === 'condominium' ? input.dueDay : null;
  if (kind === 'condominium' && !(Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 31)) throw new ValidationError('invalidDueDay');
  return { houseId, kind, amount, dueDay, ...period };
}

export function validatePeriod(input) {
  const [from, to] = [validateDate(input.from), validateDate(input.to)];
  if (from && to && to < from) throw new ValidationError('invalidPeriod');
  return { from, to };
}

/**
 * The company that provides a service to a house or to a member, and in whose name it is. Two contracts of the same service
 * cannot be valid on the same day. "saved" is the contract being changed: a mobile phone of a house, from before phones
 * belonged to members, can stay there.
 * One that costs the same every month (TV and internet, or of a member) can have that amount, which is offered when its bills are filled in.
 * A member can have several phones, each with a name: a contract with the same name is of the same phone.
 */
export function validateContract(input, { members, houses }, others, saved = null) {
  if (!isObject(input)) throw new ValidationError('invalidRequest');
  const { kind } = input;
  const stays = saved?.houseId && saved.kind === kind;
  const ofMember = MEMBER_CONTRACTS.includes(kind) && !stays;
  if (!ofMember && !stays && !HOUSE_CONTRACTS.includes(kind)) throw new ValidationError('invalidContract');
  const isMember = (id) => members.some((member) => member.id === id);
  if (ofMember) {
    if (!members.length) throw new ValidationError('needMember', 409);
    if (!isMember(input.memberId)) throw new ValidationError('memberNotFound', 404);
  } else {
    if (!houses.length) throw new ValidationError('needHouse', 409);
    if (!houses.some((house) => house.id === input.houseId)) throw new ValidationError('houseNotFound', 404);
  }
  const phone = ofMember ? validateText(input.phone, 40, 'invalidText') : '';
  const place = { houseId: ofMember ? null : input.houseId, memberId: ofMember ? input.memberId : null, lineId: null, phone };
  if (ofMember) {
    const siblings = others.filter((other) => other.memberId === place.memberId && other.kind === kind);
    const named = siblings.find((other) => other.phone.toLowerCase() === phone.toLowerCase());
    if (saved?.memberId === place.memberId && saved.kind === kind) {
      place.lineId = saved.lineId;
      if (named && named.lineId !== saved.lineId) throw new ValidationError('duplicatePhone', 409);
    } else if (siblings.length) place.lineId = named ? named.lineId : randomUUID();
  }
  const provider = validateText(input.provider, 100, 'invalidContract', { required: true });
  if (!isMember(input.holderId)) throw new ValidationError('holderMissing');
  const period = validatePeriod(input);
  if (!period.from) throw new ValidationError('invalidDate');
  const overlaps = (other) => (other.to === null || other.to >= period.from) && (period.to === null || other.from <= period.to);
  if (others.some((other) => placeOf(other) === placeOf(place) && kindsClash(other.kind, kind) && overlaps(other))) {
    throw new ValidationError(ofMember ? 'duplicatePhone' : 'duplicateContract', 409);
  }
  const isFixed = ofMember || kind === 'telecom';
  const amount = isFixed && input.amount !== undefined && input.amount !== null ? validateAmount(input.amount) : null;
  if (amount !== null && amount <= 0) throw new ValidationError('invalidAmount');
  const linkedTo = (ofMember && input.linkedTo) || null;
  if (linkedTo) {
    const linked = others.find((other) => other.id === linkedTo);
    if (linked?.kind !== 'telecom' || !isSameCompany(linked, { provider })) throw new ValidationError('invalidLink');
  }
  return { ...place, kind, provider, amount, holderId: input.holderId, linkedTo, ...period };
}

/** How something is divided by the members, in percentages that add up to 100. */
export function validateShares(input, members) {
  if (!Array.isArray(input) || !input.length) throw new ValidationError('invalidShares');
  const shares = input.map((share) => ({ memberId: share?.memberId, percent: share?.percent }));
  if (shares.some(({ memberId }) => !members.some((member) => member.id === memberId))) throw new ValidationError('memberNotFound', 404);
  const isValid = ({ percent }) => Number.isFinite(percent) && percent > 0 && percent <= 100 && sum([percent]) === percent;
  if (!shares.every(isValid) || sum(shares.map(({ percent }) => percent)) !== 100 || new Set(shares.map(({ memberId }) => memberId)).size !== shares.length) {
    throw new ValidationError('invalidShares');
  }
  return shares;
}

/** Who pays a bill or a vehicle from a day on. The one before ends on the day before. */
export function validateCharge(input, { members, houses, cars, contracts }, others) {
  if (!isObject(input) || !CHARGE_KINDS.includes(input.kind)) throw new ValidationError('invalidRequest');
  const { kind, placeId } = input;
  const phones = contracts.filter((contract) => contract.memberId && contract.kind === kind).map((contract) => ({ id: placeOf(contract) }));
  const places = { food: [{ id: FOOD.placeId }], refuels: cars, maintenance: cars, mobile: [...members, ...houses, ...phones], phoneinsurance: [...members, ...phones] }[kind] ?? houses;
  if (!places.some((place) => place.id === placeId)) throw new ValidationError('entryNotFound', 404);
  const shares = validateShares(input.shares, members);
  const from = validateDate(input.from);
  if (!from) throw new ValidationError('invalidDate');
  if (others.some((other) => other.kind === kind && other.placeId === placeId && other.from === from)) throw new ValidationError('duplicateCharge', 409);
  return { kind, placeId, from, shares };
}

/** What the registration certificate says. Only vehicles that go on the road have one, and everything in it is optional. */
function validateRegistration(kind, input = {}) {
  if (!isObject(input)) throw new ValidationError('invalidCar');
  if (!hasRegistration(kind)) return emptyRegistration();
  const [category, co2Method, wankel] = [input.category || null, input.co2Method || null, input.wankel ?? null];
  if ((category && !CATEGORIES.includes(category)) || (co2Method && !CO2_METHODS.includes(co2Method)) || ![null, true, false].includes(wankel)) {
    throw new ValidationError('invalidRequest');
  }
  let date;
  try {
    date = validateDate(input.date);
  } catch {
    throw new ValidationError('invalidRegistrationDate');
  }
  const registration = {
    ...emptyRegistration(), date, category, co2Method, wankel,
    color: validateText(input.color, 60, 'invalidText'), chassis: savedChassis(validateText(input.chassis, 40, 'invalidChassis')),
    ...Object.fromEntries(Object.keys(REGISTRATION_NUMBERS).map((name) => [name, input[name] ?? null])),
  };
  const problem = registrationProblem(registration, new Date().getFullYear());
  if (problem) throw new ValidationError(problem);
  return registration;
}

/** A vehicle and its owner. "limits" holds the km after which each part should be changed, when they are not the usual ones. */
export function validateCar(input, members, others) {
  if (!isObject(input)) throw new ValidationError('invalidCar');
  if (!members.length) throw new ValidationError('needMember', 409);
  if (!members.some((member) => member.id === input.ownerId)) throw new ValidationError('carOwnerMissing');
  const [make, model, version] = [
    validateText(input.make, 40, 'invalidCar', { required: true }), validateText(input.model, 60, 'invalidCar', { required: true }), validateText(input.version, 40, 'invalidText'),
  ];
  const { kind, electrification, limits = {} } = input;
  if (!VEHICLE_KINDS.includes(kind) || !electrificationsOf(kind).includes(electrification)) throw new ValidationError('vehicleKindMissing');
  if (!Array.isArray(input.fuels) || input.fuels.some((fuel) => !FUELS.includes(fuel))) throw new ValidationError('carFuelMissing');
  const fuels = fuelsOf(input, input.fuels);
  if (!fuels.length && !canHaveNoFuel(input)) throw new ValidationError('carFuelMissing');
  const registration = validateRegistration(kind, input.registration);
  const car = {
    ownerId: input.ownerId, kind, electrification, make, model, version, name: [make, model, version].filter(Boolean).join(' '), year: vehicleYear(registration, input.year), fuels,
    lpgSince: fuels.includes('lpg') ? input.lpgSince ?? null : null,
    plate: savedPlate(kind, validateText(input.plate, 12, 'invalidPlate')),
    endedOn: validateDate(input.endedOn), endReason: input.endReason || null,
  };
  if (car.endReason && !END_REASONS.includes(car.endReason)) throw new ValidationError('invalidRequest');
  const problem = carProblem(car, new Date().getFullYear());
  if (problem) throw new ValidationError(problem);
  if (car.plate && others.some((other) => other.plate === car.plate)) throw new ValidationError('duplicatePlate', 409);
  if (!isObject(limits) || Object.entries(limits).some(([part, limit]) =>
    !Object.hasOwn(PARTS, part) || !Number.isInteger(limit) || limit <= 0 || limit > 1_000_000)) throw new ValidationError('invalidKm');
  return { ...car, registration, notes: validateText(input.notes, 500, 'invalidText'), limits };
}

/** What refuels and maintenance have in common. The month is the budget month, which can differ from the date. */
function validateCarEntry(input, cars) {
  if (!isObject(input)) throw new ValidationError('invalidRequest');
  const car = cars.find((item) => item.id === input.carId);
  if (!car) throw new ValidationError('carNotFound', 404);
  const date = validateDate(input.date);
  if (!date) throw new ValidationError('invalidDate');
  if (car.endedOn && date > car.endedOn) throw new ValidationError('carEnded', 409);
  return { car, entry: { carId: car.id, date, month: validateMonth(input.month), amount: validateAmount(input.amount) } };
}

export function validateRefuel(input, cars) {
  const { car, entry } = validateCarEntry(input, cars);
  if (!fuelsInYear(car, Number(entry.date.slice(0, 4))).includes(input.fuel)) throw new ValidationError('invalidFuel');
  const price = input.price ?? null;
  if (price !== null && !(Number.isFinite(price) && price > 0 && price <= 100)) throw new ValidationError('invalidPrice');
  return { ...entry, fuel: input.fuel, km: validateKm(input.km), price };
}

export function validateMaintenance(input, cars) {
  const { entry } = validateCarEntry(input, cars);
  if (!Object.hasOwn(COST_TYPES, input.type ?? '')) throw new ValidationError('invalidCostType');
  const parts = input.parts ?? [];
  if (!Array.isArray(parts) || parts.some((part) => !Object.hasOwn(PARTS, part))) throw new ValidationError('invalidRequest');
  const km = (input.km ?? null) === null ? null : validateKm(input.km);
  // Without the km, the alerts could not count from this change.
  if (parts.length && km === null) throw new ValidationError('partsNeedKm');
  return {
    ...entry, type: input.type, km, title: validateText(input.title, 120, 'invalidText'),
    notes: validateText(input.notes, 1000, 'invalidText'), parts: [...new Set(parts)],
  };
}

/** One meter reading. billMonth is the month its bill counts for, and only one reading can count for a month. */
export function validateReading(meter, input, others) {
  if (!isObject(input) || !isObject(input.values)) throw new ValidationError('invalidReading');
  const date = validateDate(input.date);
  if (!date) throw new ValidationError('invalidDate');
  if (typeof input.billMonth !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(input.billMonth)) {
    throw new ValidationError('invalidMonth');
  }
  if (others.some((other) => other.billMonth === input.billMonth)) throw new ValidationError('duplicateReading', 409);
  const { fields, optional } = METERS[meter];
  const values = Object.fromEntries(fields.map((field) => {
    const value = input.values[field] ?? null;
    if (value === null ? !optional.includes(field) : !(Number.isFinite(value) && value >= 0 && value <= 10_000_000)) {
      throw new ValidationError('invalidReading');
    }
    return [field, value];
  }));
  return { date, billMonth: input.billMonth, values };
}
