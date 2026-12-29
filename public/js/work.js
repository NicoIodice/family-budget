// How each member earns a living, what the company of an employee pays, and the days that count for it. No DOM and no server code.
import { MONTHS } from './budget.js';
import { monthBefore } from './incomes.js';

/** What a member lives on. The first one of the list that a member has is the main one, so a job comes before green receipts. */
export const OCCUPATIONS = ['employee', 'freelancer', 'pensioner', 'unemployed', 'inactive'];
/** These are never together with another. */
export const LONE_OCCUPATIONS = ['unemployed', 'inactive'];
export const mainOccupation = ({ occupations }) => OCCUPATIONS.find((item) => occupations.includes(item)) ?? null;

/** What the company pays, as lines of revenue. The meal allowance is paid for each day of work. */
export const SALARY_KINDS = ['salary', 'mealAllowance', 'holidayBonus', 'christmasBonus'];
export const USUAL_MONTHS = { holidayBonus: 7, christmasBonus: 12 };

const DAY = 86_400_000;
const textOf = (time) => new Date(time).toISOString().slice(0, 10);

/** Easter Sunday, from which the holidays that change every year are counted. */
export function easterOf(year) {
  const [a, b, c] = [year % 19, Math.floor(year / 100), year % 100];
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return `${year}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
}

const FIXED_HOLIDAYS = {
  newYear: '01-01', freedom: '04-25', labour: '05-01', portugal: '06-10', assumption: '08-15', republic: '10-05', allSaints: '11-01', independence: '12-01', immaculate: '12-08', christmas: '12-25',
};
/** The holidays of Portugal in a year, with Carnival and the one of the municipality ("06-24") when the company gives them: [{ date, name }]. */
export function holidaysOf(year, { carnival = false, municipalHoliday = null } = {}) {
  const easter = Date.parse(`${easterOf(year)}T00:00:00Z`);
  return [
    ...Object.entries(FIXED_HOLIDAYS).map(([name, day]) => ({ name, date: `${year}-${day}` })),
    ...(carnival ? [{ name: 'carnival', date: textOf(easter - 47 * DAY) }] : []),
    { name: 'goodFriday', date: textOf(easter - 2 * DAY) }, { name: 'corpusChristi', date: textOf(easter + 60 * DAY) },
    ...(municipalHoliday ? [{ name: 'municipal', date: `${year}-${municipalHoliday}` }] : []),
  ].toSorted((a, b) => a.date.localeCompare(b.date));
}

const isWeekday = (date) => ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
export const weekdayHolidays = (year, rules) => holidaysOf(year, rules).filter(({ date }) => isWeekday(date));

/** The days of work that a member is away in a year: those of the vacations that are not a weekend or a holiday. */
export function daysAway(year, absences, memberId, rules) {
  const holidays = new Set(holidaysOf(year, rules).map(({ date }) => date));
  const days = new Set();
  for (const { from, to } of absences.filter((item) => item.memberId === memberId && item.year === year).flatMap(({ periods }) => periods)) {
    for (let time = Date.parse(`${from}T00:00:00Z`); textOf(time) <= to; time += DAY) days.add(textOf(time));
  }
  return [...days].filter((date) => isWeekday(date) && !holidays.has(date)).sort();
}

/** The days of work in a month (0 to 11), without weekends, holidays and vacations. */
export function workDays(year, month, rules, away = []) {
  const start = `${year}-${String(month + 1).padStart(2, '0')}`;
  const holidays = new Set(holidaysOf(year, rules).map(({ date }) => date));
  const { length } = Array.from({ length: new Date(Date.UTC(year, month + 1, 0)).getUTCDate() }, (_, day) => `${start}-${String(day + 1).padStart(2, '0')}`)
    .filter((date) => isWeekday(date) && !holidays.has(date) && !away.includes(date));
  return length;
}

/** What the company paid a member, from the oldest: { item, from, to }. A new salary ends the one before it, in the previous month. */
export function salaryPeriods(salaries, memberId) {
  const own = salaries.filter((item) => item.memberId === memberId).toSorted((a, b) => a.from.localeCompare(b.from));
  return own.map((item, index) => {
    const ends = [item.to, own[index + 1] && monthBefore(own[index + 1].from)].filter(Boolean).sort();
    return { item, from: item.from, to: ends[0] ?? null };
  });
}
export const salaryIn = (periods, month) => periods.findLast(({ from, to }) => from <= month && (!to || to >= month))?.item ?? null;

/** What the companies pay in a year, as lines of revenue: { id, memberId, kind, name, values }. */
export const salaryLines = (year, { salaries = [], absences = [] }, members) => members.flatMap((member) => {
  const periods = salaryPeriods(salaries, member.id);
  if (!periods.length) return [];
  const months = MONTHS.map((_, index) => {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`;
    return member.endedOn && month > member.endedOn.slice(0, 7) ? null : salaryIn(periods, month);
  });
  const valueOf = {
    salary: (item) => item.base,
    mealAllowance: (item, index) => item.mealRate && Math.round(item.mealRate * workDays(year, index, item, daysAway(year, absences, member.id, item)) * 100) / 100,
    holidayBonus: (item, index) => (item.holidayMonth === index + 1 ? item.holidayBonus : null),
    christmasBonus: (item, index) => (item.christmasMonth === index + 1 ? item.christmasBonus : null),
  };
  return SALARY_KINDS.map((kind) => ({ id: `${kind}-${member.id}`, memberId: member.id, kind, name: '', values: months.map((item, index) => (item && valueOf[kind](item, index)) ?? null) }))
    .filter(({ values }) => values.some((value) => value !== null));
});

/** Who is in the family without saying what they live on, or has a job without what it pays. Someone without revenues says so. */
export const membersWithoutRevenues = (members, salaries, month) => members.filter((member) => !member.endedOn
  && (!member.occupations?.length || (member.occupations.includes('employee') && !salaryPeriods(salaries, member.id).some(({ to }) => !to || to >= month))));
