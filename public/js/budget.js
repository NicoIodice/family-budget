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

/** The part of a year that belongs to one member. */
export function forMember(data, owners, memberId) {
  const owned = (kind) => data[kind].filter((line) => owners[`${kind}:${line.id}`] === memberId);
  return { revenues: owned('revenues'), expenses: owned('expenses') };
}

/** The current year if it has data, otherwise the closest earlier one, otherwise the first. */
export function defaultYear(years, currentYear) {
  if (!years.length) return null;
  return years.filter((year) => year <= currentYear).at(-1) ?? years[0];
}
