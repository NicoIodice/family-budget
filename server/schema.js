import { METERS, UNITS } from '../public/js/budget.js';
import { COST_TYPES, FUELS, PARTS } from '../public/js/car.js';
import { PERCENT_FIELDS, SUPPLIES } from '../public/js/tariffs.js';

export const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: 1,
  members: [],
  owners: {},
  closedYears: [],
  preferences: { language: 'pt-PT', theme: 'system', accent: 'teal', cards: {} },
});

const PREFERENCE_VALUES = {
  language: ['pt-PT', 'en'],
  theme: ['light', 'dark', 'system'],
  accent: ['teal', 'blue', 'violet', 'rose'],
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

export function validateMember(input, others = []) {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 40) throw new ValidationError('invalidName');
  if (others.some((other) => other.name.toLowerCase() === name.toLowerCase())) {
    throw new ValidationError('duplicateName', 409);
  }
  return { name };
}

/** The order of the cards of each page: { page: [card, ...] }. */
const isCardOrder = (value) => isObject(value) && Object.entries(value).every(([page, cards]) =>
  /^[a-z]{1,20}$/.test(page) && Array.isArray(cards) && cards.length <= 60 && new Set(cards).size === cards.length &&
  cards.every((card) => typeof card === 'string' && /^[\w-]{1,60}$/.test(card)));

export function validatePreferences(input) {
  if (!isObject(input)) throw new ValidationError('invalidPreferences');
  for (const [key, value] of Object.entries(input)) {
    if (key === 'cards' && isCardOrder(value)) continue;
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

function validateDate(value) {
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
    return { name, quantity, unit, price: optional(item.price) ? null : validateAmount(item.price), amount: validateAmount(item.amount) };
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

/** The prices of one supply from a date on. Only one tariff can start on a date. */
export function validateTariff(supply, input, others) {
  if (!isObject(input) || !isObject(input.values)) throw new ValidationError('invalidTariff');
  const from = validateDate(input.from);
  if (!from) throw new ValidationError('invalidDate');
  if (others.some((other) => other.from === from)) throw new ValidationError('duplicateTariff', 409);
  const { fields, optional } = SUPPLIES[supply];
  const values = Object.fromEntries(fields.map((field) => {
    const value = input.values[field] ?? null;
    const maximum = PERCENT_FIELDS.includes(field) ? 100 : 10_000;
    if (value === null ? !optional.includes(field) : !(Number.isFinite(value) && value >= 0 && value <= maximum)) {
      throw new ValidationError('invalidTariff');
    }
    return [field, value];
  }));
  return { from, values };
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

/** A car. "limits" holds the km after which each part should be changed, when they are not the usual ones. */
export function validateCar(input) {
  if (!isObject(input)) throw new ValidationError('invalidCar');
  const { year, fuels, limits = {} } = input;
  if (!Number.isInteger(year) || year < 1900 || year > 2100) throw new ValidationError('invalidCar');
  if (!Array.isArray(fuels) || !fuels.length || fuels.some((fuel) => !FUELS.includes(fuel))) throw new ValidationError('carFuelMissing');
  if (!isObject(limits) || Object.entries(limits).some(([part, limit]) =>
    !Object.hasOwn(PARTS, part) || !Number.isInteger(limit) || limit <= 0 || limit > 1_000_000)) throw new ValidationError('invalidKm');
  return {
    name: validateText(input.name, 60, 'invalidCar', { required: true }), year,
    fuels: FUELS.filter((fuel) => fuels.includes(fuel)), notes: validateText(input.notes, 500, 'invalidText'), limits,
  };
}

/** What refuels and maintenance have in common. The month is the budget month, which can differ from the date. */
function validateCarEntry(input, cars) {
  if (!isObject(input)) throw new ValidationError('invalidRequest');
  const car = cars.find((item) => item.id === input.carId);
  if (!car) throw new ValidationError('carNotFound', 404);
  const date = validateDate(input.date);
  if (!date) throw new ValidationError('invalidDate');
  return { car, entry: { carId: car.id, date, month: validateMonth(input.month), amount: validateAmount(input.amount) } };
}

export function validateRefuel(input, cars) {
  const { car, entry } = validateCarEntry(input, cars);
  if (!car.fuels.includes(input.fuel)) throw new ValidationError('invalidFuel');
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
    notes: validateText(input.notes, 500, 'invalidText'), parts: [...new Set(parts)],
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
