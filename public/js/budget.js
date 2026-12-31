// Budget calculations. No DOM and no server code, so everything here is easy to test.

export const MONTHS = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

const present = (values) => values.filter((value) => value !== null);
const cents = (value) => Math.round(value * 100) / 100;

export const sum = (values) => cents(present(values).reduce((total, value) => total + value, 0));

/** Average of the filled months, or null when there are none. */
export function average(values) {
  const filled = present(values);
  return filled.length ? cents(sum(filled) / filled.length) : null;
}

/** Total per month. A month without any value stays empty instead of becoming zero. */
export function monthlyTotals(lines) {
  return MONTHS.map((_, month) => {
    const values = present(lines.map((line) => line.values[month]));
    return values.length ? sum(values) : null;
  });
}

/** Monthly revenues, expenses (savings included) and the money left. */
export function summarise({ revenues, expenses }) {
  const revenueTotals = monthlyTotals(revenues);
  const expenseTotals = monthlyTotals(expenses);
  return {
    revenues: revenueTotals,
    expenses: expenseTotals,
    available: revenueTotals.map((value, month) =>
      (value === null || expenseTotals[month] === null ? null : cents(value - expenseTotals[month]))),
  };
}

const YEARS_IN_SIGHT = 5; // how far back the choice of the year goes, even without data

/**
 * The years of the header, from the newest: [{ year, exists }]. They go back to the first one with a folder, and those in the
 * middle without one are there too, but cannot be chosen. The current one, the one in use and the one being shown can always
 * be. The next one waits for its plan to be started, even when a reading or a purchase already counts for it.
 */
export function yearsToChoose(state, now) {
  const turn = yearTurn(state, now);
  const isWaiting = (item) => turn?.next === item && !isStarted(turn);
  const existing = [...[...state.folders, now.getFullYear()].filter((item) => !isWaiting(item)), defaultYear(state, now), ...(turn && isStarted(turn) ? [turn.next] : []), state.year];
  const [last, first] = [Math.max(...existing), Math.min(...existing, now.getFullYear() - YEARS_IN_SIGHT)];
  return Array.from({ length: last - first + 1 }, (_, index) => ({ year: last - index, exists: existing.includes(last - index) }));
}

/** The years whose data is only read when it is asked for are left out. */
export const withoutArchive = (years, { archivedYears }) => years.filter((year) => !archivedYears.includes(year));

const FIRST_DAY = 25; // from this day on, the family is already managing the next month

/** The budget month ("2031-01") of a date ("2030-12-25"). */
export function budgetMonth(date) {
  const [year, month, day] = date.split('-').map(Number);
  const index = year * 12 + month - 1 + (day >= FIRST_DAY ? 1 : 0);
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

const textOf = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');

/** How many months of a year have started, counting the one being managed now. */
export function monthsSoFar(year, now) {
  const [current, month] = budgetMonth(textOf(now)).split('-').map(Number);
  if (year === current) return month;
  return year < current ? 12 : 0;
}

/** The month (0 to 11) of a year that is being managed now, or null when it belongs to another year. */
export function managedMonth(year, now) {
  const months = monthsSoFar(year, now);
  return months > 0 && monthsSoFar(year + 1, now) === 0 ? months - 1 : null;
}

const isLastDays = (now) => now.getMonth() === 11 && now.getDate() >= FIRST_DAY;

/** The month to highlight in a year, or null. The last days of December are only of January after the year is closed. */
export function shownMonth(year, now, { closedYears }) {
  if (isLastDays(now) && !closedYears.includes(now.getFullYear())) return year === now.getFullYear() ? 11 : null;
  return managedMonth(year, now);
}

/** Value per month of one expense table; a month without values stays empty. */
export function expenseTotals({ entries, months }) {
  if (months) return months.map((month) => month.amount);
  return MONTHS.map((_, month) => {
    const amounts = entries.filter((entry) => entry.month === month).map((entry) => entry.amount);
    return amounts.length ? sum(amounts) : null;
  });
}

/** Units of the lines of a receipt. */
export const UNITS = ['un', 'kg', 'l'];
/** The rates of VAT in mainland Portugal. A line can have another one. */
export const VAT_RATES = [6, 13, 23, 0];

/** The VAT that is already in the amounts of the lines of a receipt, by rate: [{ rate, amount }]. Lines without a rate are left out. */
export function vatOfItems(items) {
  const rates = Object.groupBy(items.filter(({ vat }) => vat), ({ vat }) => vat);
  return Object.entries(rates).map(([rate, own]) => ({ rate: Number(rate), amount: sum([sum(own.map(({ amount }) => amount)) * rate / (100 + Number(rate))]) }))
    .toSorted((a, b) => a.rate - b.rate);
}

/** A text without accents and capitals, to compare it with what was typed. */
export const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Finds the receipt lines that contain every word, ignoring accents and capitals. year and month (1 to 12) are
 * optional and are those of the budget, as in the table of the purchases, and day is that of the date of the purchase.
 */
export function searchItems(receipts, { text = '', year = null, month = null, day = null, oldestFirst = false }) {
  const words = plain(text).split(/\s+/).filter(Boolean);
  const dateOf = (receipt) => receipt.date ?? `${receipt.year}-${String(receipt.month + 1).padStart(2, '0')}`;
  return receipts
    .filter((receipt) => (year === null || receipt.year === year) && (month === null || receipt.month + 1 === month)
      && (day === null || Number(receipt.date?.slice(8)) === day))
    .toSorted((a, b) => dateOf(b).localeCompare(dateOf(a)) * (oldestFirst ? -1 : 1))
    .flatMap((receipt) => receipt.items
      .filter((item) => words.every((word) => plain(item.name).includes(word)))
      .map((item) => ({ receipt, item })));
}

/** What the lines found add up to. Quantities are added per unit. */
export function itemTotals(found) {
  const quantities = {};
  for (const { item } of found) {
    if (item.quantity !== null) quantities[item.unit] = (quantities[item.unit] ?? 0) + item.quantity;
  }
  return { amount: sum(found.map(({ item }) => item.amount)), quantities, purchases: new Set(found.map(({ receipt }) => receipt.id)).size };
}

const TOLERANCE = 0.05;

/** The same or less is good, up to 5% more is a warning, and above that is bad. */
export function compareAmounts(current, previous) {
  let status = 'bad';
  if (current <= previous) status = 'good';
  else if (current <= previous * (1 + TOLERANCE) + 1e-9) status = 'warning';
  return { status, change: previous > 0 ? (current - previous) / previous : null };
}

/**
 * Compares the monthly average with the year before. Only months filled in both years count, so an
 * unfinished year is compared fairly.
 */
export function compareAverages(values, previousValues) {
  const both = MONTHS.map((_, month) => month).filter((month) => values[month] !== null && previousValues[month] !== null);
  if (!both.length) return null;
  const current = average(both.map((month) => values[month]));
  const previous = average(both.map((month) => previousValues[month]));
  return { ...compareAmounts(current, previous), previous, months: both.length };
}

/** Reads what a person types: "12,50", "1.234,50" or a sum such as "10,20 + 5,30". Empty gives null. */
export function parseAmount(text) {
  if (!text.trim()) return null;
  return sum(text.split('+').map((part) => {
    const term = part.replace(/[\s€]/g, '');
    if (/^-?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(term)) return Number(term.replaceAll('.', '').replace(',', '.'));
    if (/^-?\d{1,3}(,\d{3})+\.\d{1,2}$/.test(term)) return Number(term.replaceAll(',', ''));
    if (/^-?\d+([.,]\d{1,2})?$/.test(term)) return Number(term.replace(',', '.'));
    throw new Error('invalidAmount');
  }));
}

/**
 * The kinds of bill with a meter that is read by the family. "delay" is the usual number of months between a reading
 * and the month its bill counts for; each reading keeps its own month, so exceptions are possible. Energy readings
 * counted for the next month until November 2026, when the company started to bill them in the same month.
 */
const ENERGY = { delay: 1, newDelay: { from: '2026-11-01', delay: 0 } };
const ELECTRICITY = ['offPeak', 'peak', 'mid'];
export const METERS = {
  energy: { ...ENERGY, fields: [...ELECTRICITY, 'gas'], optional: ['gas'], uses: { electricity: ELECTRICITY, gas: ['gas'] } },
  electricity: { ...ENERGY, fields: ELECTRICITY, optional: [], uses: { electricity: ELECTRICITY } },
  gas: { ...ENERGY, fields: ['gas'], optional: [], uses: { gas: ['gas'] } },
  water: { delay: 2, fields: ['water'], optional: [], uses: { water: ['water'] } },
};

/** The month ("2031-01") that a reading taken on a date ("2030-11-20") normally counts for. */
export function billMonth(meter, date) {
  const [year, month] = date.split('-').map(Number);
  const { delay, newDelay } = METERS[meter];
  const index = year * 12 + (month - 1) + (newDelay && date >= newDelay.from ? newDelay.delay : delay);
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** What the user confirms in the plan of a new year, because it can change with it. */
export const PLAN_STEPS = ['members', 'work', 'contracts', 'tariffs'];

/**
 * The passage to a new year, or null: { year, next, stage, over, canClose }. It starts on 1 December and lasts until the plan
 * of the next year is closed, which closes this one too. The stages are "ending" and "over", before and after 31 December,
 * while the plan was not started; "draft", while something is to be confirmed; and "ready". Without a plan, only the first
 * half of the next year asks for it, so that old years added later do not.
 */
export function yearTurn({ years, expenseYears, config: { closedYears, members = [], plan = {} } }, now) {
  const current = now.getFullYear();
  const hasData = (item) => years.includes(item) || expenseYears.includes(item);
  const isDecember = now.getMonth() === 11;
  const year = isDecember ? current : current - 1;
  const started = plan.year === year + 1;
  const isAsked = isDecember ? members.length > 0 || hasData(year) : now.getMonth() < 6 && hasData(year);
  if (closedYears.includes(year) || !(started || isAsked)) return null;
  const pending = PLAN_STEPS.filter((step) => !plan.reviewed?.includes(step));
  let stage = isDecember ? 'ending' : 'over';
  if (started) stage = pending.length ? 'draft' : 'ready';
  return { year, next: year + 1, stage, over: !isDecember, canClose: started && (!isDecember || isLastDays(now)) };
}

export const isStarted = ({ stage }) => ['draft', 'ready'].includes(stage);

/** The year in use, which only changes when the plan of the next one is closed. */
export function defaultYear(state, now) {
  const current = now.getFullYear();
  return yearTurn(state, now)?.year ?? (state.config.closedYears.includes(current) ? current + 1 : current);
}

/** Whether a year can be closed now. The one in use needs the plan of the next one, and others only have to be over. */
export function closingProblem(year, state, now) {
  const turn = yearTurn(state, now);
  if (turn?.year === year) {
    if (!isStarted(turn)) return 'planNotStarted';
    return turn.canClose ? null : 'yearNotOver';
  }
  return year < now.getFullYear() || state.config.closedYears.includes(year) ? null : 'yearNotOver';
}

/** The years that can go to the archive, from the newest: those with data that are over, except the last one until it is closed. */
export function archivableYears(state, now) {
  const turn = yearTurn(state, now);
  return [...new Set([...state.years, ...state.expenseYears])].filter((year) => year < now.getFullYear() && turn?.year !== year).sort((a, b) => b - a);
}

/** How many months of a year should be filled in: those before the month being managed, so December counts from the 25th. */
export const monthsToCheck = (year, now) => (managedMonth(year, now) ?? monthsSoFar(year, now));

/**
 * What is missing in the first months of a year, for food and for each bill (see billSlots() in household.js):
 * amounts, readings (only after the first one ever taken) and bills still to be paid. A bill is only missing in the
 * months with a contract, and food only when there is somebody to feed. A zero is a value, so it is not missing.
 */
export function missingData(data, slots, monthCount, { hasFood = true } = {}) {
  const months = MONTHS.map((_, month) => month).slice(0, monthCount);
  const collect = (tables, isMissing) => tables
    .map((table) => ({ table: table.key, months: months.filter((month) => isMissing(table, month)) }))
    .filter((row) => row.months.length > 0);
  const food = { key: 'food', active: Array(12).fill(hasFood) };
  const totals = Object.fromEntries([food, ...slots].map(({ key }) => [key, expenseTotals(key === 'food' ? data.food : data.bills[key] ?? { months: Array(12).fill({ amount: null }) })]));
  const keyOf = (month) => `${data.year}-${String(month + 1).padStart(2, '0')}`;
  return {
    amounts: collect([food, ...slots], ({ key, active }, month) => active[month] && totals[key][month] === null),
    readings: collect(slots.filter(({ kind }) => Object.hasOwn(METERS, kind)), ({ key, active }, month) => {
      const taken = (data.readings[key] ?? []).map((reading) => reading.billMonth);
      return active[month] && taken.some((other) => other < keyOf(month)) && !taken.includes(keyOf(month));
    }),
    unpaid: collect(slots, ({ key }, month) => totals[key][month] > 0 && !data.bills[key].months[month].paid),
  };
}

/** Adds the consumption since the previous reading. It is empty when one of the two values is missing. */
export function withConsumption(meter, readings) {
  const total = (reading, fields) => {
    const values = fields.map((field) => reading?.values[field] ?? null);
    return values.includes(null) ? null : sum(values);
  };
  const sorted = readings.toSorted((a, b) => a.billMonth.localeCompare(b.billMonth));
  return sorted.map((reading, index) => ({
    ...reading,
    consumption: Object.fromEntries(Object.entries(METERS[meter].uses).map(([use, fields]) => {
      const [now, before] = [total(reading, fields), total(sorted[index - 1], fields)];
      return [use, now === null || before === null ? null : cents(now - before)];
    })),
  }));
}
