// What the members of the family receive, except the rents, which belong to a property. No DOM and no server code.
import { MONTHS, sum } from './budget.js';

export const INCOME_KINDS = ['salary', 'mealAllowance', 'holidayBonus', 'christmasBonus', 'bonus', 'freelance', 'pension', 'benefit', 'other'];
/** Those that are normally received once a year, and not every month. */
export const ONCE_KINDS = ['holidayBonus', 'christmasBonus', 'bonus'];

/** The green receipts that are not frequent are one line together, whoever they are for. */
const isOccasional = ({ kind, once }) => kind === 'freelance' && once;
/** What identifies an income of a member: its kind and its name, whatever the amount is. */
const lineOf = (income) => (isOccasional(income) ? [income.memberId, income.kind] : [income.memberId, income.kind, income.name.toLowerCase()]).join('|');
export const isSameIncome = (a, b) => lineOf(a) === lineOf(b);

/**
 * The incomes together, one for each member, kind and name: { id, memberId, kind, name, occasional, items }, with the items from the
 * oldest: { item, from, to }. A new monthly amount ends the one before it. What is received once has only one month.
 */
export function incomeLines(incomes) {
  const groups = Object.values(Object.groupBy(incomes, lineOf));
  return groups.map((group) => {
    const sorted = group.toSorted((a, b) => a.from.localeCompare(b.from));
    const monthly = sorted.filter(({ once }) => !once);
    const { id, memberId, kind, name } = sorted[0];
    const occasional = isOccasional(sorted[0]);
    return {
      id: `income-${id}`, memberId, kind, name: occasional ? '' : name, occasional,
      items: sorted.map((item) => {
        if (item.once) return { item, from: item.from, to: item.from };
        const next = monthly[monthly.indexOf(item) + 1];
        const ends = [item.to, next && monthBefore(next.from)].filter(Boolean).sort();
        return { item, from: item.from, to: ends[0] ?? null };
      }),
    };
  });
}

export function monthBefore(month) {
  const [year, number] = month.split('-').map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`;
}

/** What an income gives in each month of a year, or null. Nothing is received after the month when the member left. */
export function incomeValues(year, { items }, endedOn = null) {
  return MONTHS.map((_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`;
    if (endedOn && month > endedOn.slice(0, 7)) return null;
    const received = items.filter(({ from, to }) => from <= month && (!to || to >= month));
    return received.length ? sum(received.map(({ item }) => item.amount)) : null;
  });
}

/** The incomes of a year, as lines of revenue: { id, memberId, kind, name, values }. */
export const incomesOfYear = (year, incomes, members) => incomeLines(incomes)
  .map(({ items, ...line }) => ({ ...line, values: incomeValues(year, { items }, members.find(({ id }) => id === line.memberId)?.endedOn) }))
  .filter(({ values }) => values.some((value) => value !== null));
