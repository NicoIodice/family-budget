import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countedMonth, daysAway, easterOf, holidaysOf, mainOccupation, mealDays, membersWithoutRevenues, missingRevenue, salaryLines, weekdayHolidays, workDays } from '../public/js/work.js';
import { closingOf } from '../server/closing.js';
import { dummyStore } from './helpers/dummy.js';

const salary = (change) => ({
  id: 's', memberId: 'm', employer: '', base: 1000, holidayBonus: 900, holidayMonth: 7, christmasBonus: 800, christmasMonth: 12, mealRate: 5, carnival: true, municipalHoliday: '06-24', payDay: 20, from: '2026-01', to: null, ...change,
});
const members = [{ id: 'm', name: 'Ana', endedOn: null, occupations: ['employee'] }];

test('the holidays of Portugal follow Easter, and Carnival and the municipality are only for who has them', () => {
  assert.deepEqual([2024, 2025, 2026, 2027, 2038].map(easterOf), ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2038-04-25']);
  const of = (rules) => Object.fromEntries(holidaysOf(2026, rules).map(({ name, date }) => [name, date.slice(5)]));
  assert.deepEqual([of({ carnival: true }).carnival, of().goodFriday, of().corpusChristi, of({ municipalHoliday: '06-24' }).municipal], ['02-17', '04-03', '06-04', '06-24']);
  assert.deepEqual([Object.keys(of()).length, of().carnival, of().municipal], [12, undefined, undefined]);
  assert.ok(!weekdayHolidays(2026).some(({ name }) => ['freedom', 'assumption', 'allSaints'].includes(name))); // on a weekend
});

test('the days of work leave out weekends, holidays and vacations', () => {
  const rules = { carnival: true, municipalHoliday: '06-24' };
  assert.deepEqual(Array.from({ length: 12 }, (_, month) => workDays(2026, month, rules)), [21, 19, 22, 21, 20, 19, 23, 21, 22, 21, 21, 20]);
  // From a Friday to a Tuesday there are 3 days of work, and a holiday is not one. The same day twice counts once.
  const absences = [{ memberId: 'm', year: 2026, periods: [{ from: '2026-08-14', to: '2026-08-18' }, { from: '2026-08-18', to: '2026-08-18' }, { from: '2026-06-24', to: '2026-06-24' }] }, { memberId: 'x', year: 2026, periods: [{ from: '2026-08-20', to: '2026-08-20' }] }];
  const away = daysAway(2026, absences, 'm', rules);
  assert.deepEqual(away, ['2026-08-14', '2026-08-17', '2026-08-18']);
  assert.equal(workDays(2026, 7, rules, away), 18);
});

test('the salary, its bonuses and the meal allowance are revenues of each month', () => {
  const household = { salaries: [salary({ to: null }), salary({ id: 't', base: 1100, mealRate: null, from: '2026-09' })], absences: [{ memberId: 'm', year: 2026, periods: [{ from: '2026-02-02', to: '2026-02-03' }] }] };
  const of = (year, who = members) => Object.fromEntries(salaryLines(year, household, who).map(({ kind, values }) => [kind, values]));
  const lines = of(2026);
  assert.deepEqual(lines.salary, [...Array(8).fill(1000), ...Array(4).fill(1100)]);
  assert.deepEqual(lines.mealAllowance, [105, 85, 110, 105, 100, 95, 115, 105, null, null, null, null]);
  assert.deepEqual([lines.holidayBonus[6], lines.holidayBonus[5], lines.christmasBonus[11]], [900, null, 800]);
  assert.deepEqual(Object.keys(of(2027)), ['salary', 'holidayBonus', 'christmasBonus']);
  assert.deepEqual(of(2025), {});
  assert.equal(of(2026, [{ ...members[0], endedOn: '2026-03-10' }]).salary.filter(Boolean).length, 3);
});

test('a payslip paid at the end of the month, or until the 8th of the next, counts in the next month, with its own days of work and without the vacations of its month', () => {
  assert.deepEqual([1, 8, 9, 23, 24, 31].map((payDay) => countedMonth('2026-07', { payDay })), ['2026-08', '2026-08', '2026-07', '2026-07', '2026-08', '2026-08']);
  assert.equal(countedMonth('2026-12', { payDay: 26 }), '2027-01');
  const household = {
    salaries: [salary({ payDay: 26, from: '2025-12', christmasMonth: 11 })],
    absences: [{ memberId: 'm', year: 2026, periods: [{ from: '2026-01-05', to: '2026-01-06' }, { from: '2026-08-03', to: '2026-08-04' }] }, { memberId: 'm', year: 2025, periods: [{ from: '2025-12-29', to: '2025-12-30' }] }],
  };
  const of = (year, change = household) => Object.fromEntries(salaryLines(year, change, members).map(({ kind, values }) => [kind, values]));
  const lines = of(2026);
  assert.deepEqual([lines.salary[0], lines.mealAllowance[0]], [1000, 90]); // the 20 days of December, without 2 of vacations
  assert.deepEqual([lines.holidayBonus[6], lines.holidayBonus[7], lines.christmasBonus[11]], [null, 900, 800]);
  // The vacations of January come out of February, and those of August out of September.
  assert.deepEqual([lines.mealAllowance[1], lines.mealAllowance[7], lines.mealAllowance[8]], [95, 115, 95]);
  assert.deepEqual(mealDays(2026, household, members[0]).slice(6, 9), [19, 23, 19]);
  assert.deepEqual(of(2025), {});
  // The last payslip is still received in the month after.
  const ended = [{ ...household.salaries[0], to: '2026-04' }];
  assert.deepEqual(of(2026, { salaries: ended }).salary.map(Boolean).lastIndexOf(true), 4);
  assert.deepEqual([membersWithoutRevenues(members, { salaries: ended }, '2026-05').length, membersWithoutRevenues(members, { salaries: ended }, '2026-06').length], [0, 1]);
  // When the day changes, two payslips are in one month.
  const changed = [...household.salaries, salary({ id: 't', from: '2026-03', payDay: 15 })];
  assert.deepEqual(of(2026, { salaries: changed }).salary.slice(0, 5), [1000, 1000, 2000, 1000, 1000]);
  assert.equal(mealDays(2026, { ...household, salaries: changed }, members[0])[2], 41); // 19 of February and 22 of March
  assert.equal(mealDays(2026, { salaries: [salary({ from: '2026-06' })] }, members[0])[4], null);
});

test('a job is the main means of support, and who has nothing defined is known', () => {
  assert.deepEqual([mainOccupation({ occupations: ['freelancer', 'employee'] }), mainOccupation({ occupations: [] })], ['employee', null]);
  const list = [members[0], { id: 'a', occupations: [] }, { id: 'b', occupations: ['unemployed'] }, { id: 'c', occupations: ['freelancer'] }, { id: 'd', occupations: [], endedOn: '2026-01-01' }];
  assert.deepEqual(membersWithoutRevenues(list, {}, '2026-05').map(({ id }) => id), ['m', 'a', 'c']);
  const incomes = [{ memberId: 'c', kind: 'freelance' }, { memberId: 'm', kind: 'freelance' }];
  assert.deepEqual(membersWithoutRevenues(list, { incomes }, '2026-05').map(({ id }) => id), ['m', 'a']); // a job also needs its salary
  assert.deepEqual(list.slice(0, 4).map((member) => missingRevenue(member, {}, '2026-05')), ['salary', 'work', null, 'freelance']);
  assert.deepEqual(membersWithoutRevenues(list, { incomes, salaries: [salary({ to: '2026-04' })] }, '2026-05').map(({ id }) => id), ['m', 'a']);
  assert.deepEqual(membersWithoutRevenues(list, { incomes, salaries: [salary()] }, '2026-05').map(({ id }) => id), ['a']);
});

test('salaries and vacations are checked, kept and removed', async () => {
  const { store } = await dummyStore();
  const { id: _, memberId: _member, ...values } = salary();
  await assert.rejects(store.addMember({ name: 'Rui', occupations: ['employee'], salary: { ...values, base: null } }), { code: 'invalidBase' });
  assert.equal((await store.getMembers()).length, 0); // nothing is saved when the salary is wrong
  const ana = await store.addMember({ name: 'Ana', occupations: ['freelancer', 'employee'], socialSecurity: true, salary: values });
  assert.deepEqual([ana.occupations, ana.socialSecurity], [['employee', 'freelancer'], true]);
  const [saved] = (await store.getHousehold()).salaries;
  assert.deepEqual(saved, { ...values, id: saved.id, memberId: ana.id });

  const rui = await store.addMember({ name: 'Rui', occupations: ['unemployed'] });
  await assert.rejects(store.updateMember(rui.id, { ...rui, occupations: ['unemployed', 'freelancer'] }), { code: 'loneOccupation' });
  const add = (change) => store.addHouseholdItem('salaries', { ...values, memberId: rui.id, ...change });
  for (const [change, code] of [
    [{ memberId: 'x' }, 'memberNotFound'], [{ base: 0 }, 'invalidBase'], [{ mealRate: -1 }, 'invalidMealRate'], [{ holidayBonus: 0 }, 'invalidHolidayBonus'], [{ christmasBonus: 'x' }, 'invalidChristmasBonus'],
    [{ holidayMonth: 13 }, 'invalidRequest'], [{ payDay: 0 }, 'invalidRequest'], [{ municipalHoliday: '02-30' }, 'invalidMunicipalHoliday'], [{ from: '2026-13' }, 'invalidMonth'], [{ to: '2025-01' }, 'invalidPeriod'], [{ memberId: ana.id }, 'duplicateSalary'],
  ]) await assert.rejects(add(change), { code });
  const job = await add({ holidayBonus: null, municipalHoliday: null });
  assert.deepEqual((await store.getMembers())[1].occupations, ['employee']); // it follows from the salary
  await store.updateMember(rui.id, { name: 'Rui' });
  assert.deepEqual((await store.getMembers())[1].occupations, ['employee']);
  await assert.rejects(store.updateMember(rui.id, { name: 'Rui', occupations: ['unemployed'] }), { code: 'salaryStillOpen' });
  await store.updateHouseholdItem('salaries', job.id, { ...job, to: '2026-04' });
  await store.updateMember(rui.id, { name: 'Rui', occupations: ['unemployed'] });
  await assert.rejects(store.removeMember(rui.id), { code: 'memberHasIncomes' });

  const away = (periods, year = 2026) => store.addHouseholdItem('absences', { memberId: rui.id, year, periods });
  for (const periods of [[{ from: null, to: '2026-05-01' }], [{ from: '2026-05-02', to: '2026-05-01' }], [{ from: '2025-12-31', to: '2026-01-02' }]]) await assert.rejects(away(periods), { code: 'invalidVacation' });
  assert.deepEqual((await away([{ from: '2026-05-04', to: null }, { from: '2026-02-02', to: '2026-02-03' }])).periods, [{ from: '2026-02-02', to: '2026-02-03' }, { from: '2026-05-04', to: '2026-05-04' }]);
  await assert.rejects(away([]), { code: 'invalidRequest' }); // one for each year
  await store.removeHouseholdItem('salaries', job.id);
  await store.removeMember(rui.id);
  assert.deepEqual((await store.getHousehold()).absences, []);
});

test('a closed year keeps the salaries and its vacations', () => {
  const household = { houses: [], contracts: [], amounts: [], cars: [], salaries: [salary()], absences: [{ year: 2024 }, { year: 2025 }, { year: 2026 }, { year: 2027 }] };
  const closing = closingOf(2026, { config: { members, owners: {} }, household, readings: [], tariffs: {}, refuels: [] });
  assert.deepEqual([closing.salaries.length, closing.absences.map(({ year }) => year)], [1, [2025, 2026]]); // December can be paid in January
});
