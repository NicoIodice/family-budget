// How each member earns a living, what the company of an employee pays, and the days that count for it. No DOM and no server code.
import { MONTHS, sum } from './budget.js';
import { monthBefore } from './incomes.js';
import { withheldTax } from './irs.js';

/** What a member lives on. The first one of the list that a member has is the main one, so a job comes before green receipts. */
export const OCCUPATIONS = ['employee', 'freelancer', 'pensioner', 'unemployed', 'inactive'];
/** These are never together with another. */
export const LONE_OCCUPATIONS = ['unemployed', 'inactive'];
export const mainOccupation = ({ occupations }) => OCCUPATIONS.find((item) => occupations.includes(item)) ?? null;

/** What the company pays, as lines of revenue. The meal allowance is paid for each day of work. */
export const SALARY_KINDS = ['salary', 'mealAllowance', 'holidayBonus', 'christmasBonus', 'bonus'];
/** What an employee pays to the social security, in percentage. */
export const SOCIAL_SECURITY = 11;
/** The best known holidays of a municipality, to choose. Any other day can be typed. */
export const MUNICIPAL_HOLIDAYS = ['06-24', '06-13', '05-12', '06-29', '07-04', '09-07', '09-15'];
export const USUAL_PAY_DAY = 26;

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

export const isWeekday = (date) => ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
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

/** Days of vacations as periods: { from, to }. Two days are together when there is only a weekend or a holiday between them. */
export function periodsOf(days, rules) {
  const periods = [];
  for (const day of days.toSorted()) {
    const last = periods.at(-1);
    let next = last && Date.parse(`${last.to}T00:00:00Z`) + DAY;
    const holidays = new Set(holidaysOf(Number(day.slice(0, 4)), rules).map(({ date }) => date));
    while (last && textOf(next) < day && (!isWeekday(textOf(next)) || holidays.has(textOf(next)))) next += DAY;
    if (last && textOf(next) === day) last.to = day;
    else periods.push({ from: day, to: day });
  }
  return periods;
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

const [LAST_EARLY_DAY, FIRST_LATE_DAY] = [8, 24];
/**
 * The budget month where a payslip counts. What is paid at the end of a month is to spend in the next one. Until the 8th, it
 * is already paid in the next month. Only what is paid between them counts in the month of the payslip.
 */
export function countedMonth(payslip, { payDay }) {
  if (payDay > LAST_EARLY_DAY && payDay < FIRST_LATE_DAY) return payslip;
  const [year, month] = payslip.split('-').map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

/** The company closes the payslip on this day: the vacations after it come out of the next one. */
const LAST_DAY_OF_PAYSLIP = 20;
/** Whether a payslip is made before its month ends. One that is paid in the next month already knows every day. */
const closesEarly = ({ payDay }) => payDay > LAST_EARLY_DAY;

/**
 * The payslips that count in a year: { item, payslip, index, mealDays }, with the month of the payslip ("2026-07") and the one
 * where it counts (0 to 11). The first one can be of December of the year before. The days of the meal allowance are the days of work of the
 * month of the payslip, without the vacations until the 20th and those after the 20th of the month before. The last payslip has no next one, so it takes all.
 */
function payslipsOf(year, { salaries = [], absences = [] }, member) {
  const periods = salaryPeriods(salaries, member.id);
  const itemOf = (payslip) => (member.endedOn && payslip > member.endedOn.slice(0, 7) ? null : salaryIn(periods, payslip));
  const awayIn = (payslip, item) => daysAway(Number(payslip.slice(0, 4)), absences, member.id, item).filter((date) => date.startsWith(payslip));
  const isLate = (date) => Number(date.slice(8)) > LAST_DAY_OF_PAYSLIP;
  return [[year - 1, 11], ...MONTHS.map((_, month) => [year, month])].flatMap(([payslipYear, month]) => {
    const payslip = `${payslipYear}-${String(month + 1).padStart(2, '0')}`;
    const item = itemOf(payslip);
    const counted = item && countedMonth(payslip, item);
    if (!counted?.startsWith(`${year}-`)) return [];
    const next = month === 11 ? `${payslipYear + 1}-01` : `${payslipYear}-${String(month + 2).padStart(2, '0')}`;
    const leavesLate = closesEarly(item) && itemOf(next);
    const away = awayIn(payslip, item).filter((date) => !leavesLate || !isLate(date));
    const before = monthBefore(payslip);
    const itemBefore = itemOf(before);
    const late = itemBefore && closesEarly(itemBefore) ? awayIn(before, itemBefore).filter(isLate) : [];
    return [{ item, payslip, index: Number(counted.slice(5)) - 1, mealDays: Math.max(0, workDays(payslipYear, month, item, away) - late.length) }];
  });
}

/** The days of meal allowance that count in each month of a year, null in a month without a payslip. Two payslips are in the same month when the day it is paid changes. */
export function mealDays(year, household, member) {
  const days = MONTHS.map(() => null);
  for (const { index, mealDays: count } of payslipsOf(year, household, member)) days[index] = (days[index] ?? 0) + count;
  return days;
}

const cents = (value) => Math.round(value * 100) / 100;

/** What a prize is worth in a year, before the discounts: an amount, or a percentage of the salaries and bonuses of 12 months. */
export function prizeTotal({ base, holidayBonus, christmasBonus, prize }) {
  if (!prize) return null;
  return prize.amount ?? cents(prize.percent / 100 * sum([base * 12, ...[holidayBonus, christmasBonus].filter(Boolean).map(({ amount }) => amount ?? base)]));
}

/**
 * What is received with a payslip: { salary, holidayBonus, christmasBonus, bonus }, each one null or { gross, social, tax, other, net }.
 * The tax of a holiday or Christmas bonus is apart. A prize is added to the salary, so it pays what the tax goes up.
 */
export function payOf(item, payslip) {
  const { base, socialSecurity, deductions, prize } = item;
  const month = Number(payslip.slice(5));
  const paidIn = item.payDay <= LAST_EARLY_DAY ? countedMonth(payslip, item) : payslip;
  const part = (gross, { tax = withheldTax(gross, item, paidIn), hasSocial = true, other = 0 } = {}) => {
    const social = hasSocial ? cents(gross * socialSecurity / 100) : 0;
    return { gross, social, tax, other, net: cents(gross - social - tax - other) };
  };
  const extra = (bonus) => (bonus?.month === month ? part(bonus.amount ?? base) : null);
  const prizePart = () => {
    const total = prizeTotal(item);
    const each = cents(total / prize.months.length);
    const gross = month === Math.max(...prize.months) ? cents(total - each * (prize.months.length - 1)) : each; // the last one has the cents left
    return part(gross, { tax: withheldTax(cents(base + gross), item, paidIn) - withheldTax(base, item, paidIn), hasSocial: prize.social });
  };
  return {
    salary: part(base, { other: deductions ?? 0 }), holidayBonus: extra(item.holidayBonus), christmasBonus: extra(item.christmasBonus),
    bonus: prize?.months.includes(month) ? prizePart() : null,
  };
}

/** What the companies pay in a year, in net amounts, as lines of revenue: { id, memberId, kind, name, values }. */
export const salaryLines = (year, household, members) => members.flatMap((member) => {
  const values = Object.fromEntries(SALARY_KINDS.map((kind) => [kind, MONTHS.map(() => null)]));
  for (const { item, payslip, index, mealDays: count } of payslipsOf(year, household, member)) {
    const pay = payOf(item, payslip);
    for (const kind of SALARY_KINDS) {
      const paid = kind === 'mealAllowance' ? item.mealRate && item.mealRate * count : pay[kind]?.net ?? null;
      if (paid !== null) values[kind][index] = sum([values[kind][index] ?? 0, paid]);
    }
  }
  return SALARY_KINDS.map((kind) => ({ id: `${kind}-${member.id}`, memberId: member.id, kind, name: '', values: values[kind] }))
    .filter((line) => line.values.some((value) => value !== null));
});

const hasFreelance = (member, incomes) => incomes.some(({ memberId, kind }) => memberId === member.id && kind === 'freelance');

/** What is missing to know the revenues of a member: "work" (what they live on), "salary", "freelance" (the green receipts, when there is no job) or null. */
export function missingRevenue(member, { salaries = [], incomes = [] }, month) {
  const main = mainOccupation(member);
  if (!main) return 'work';
  if (main === 'employee') return salaryPeriods(salaries, member.id).some(({ item, to }) => !to || countedMonth(to, item) >= month) ? null : 'salary';
  return main === 'freelancer' && !hasFreelance(member, incomes) ? 'freelance' : null;
}
export const membersWithoutRevenues = (members, household, month) => members.filter((member) => !member.endedOn && missingRevenue(member, household, month));
