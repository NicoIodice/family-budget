import assert from 'node:assert/strict';
import { test } from 'node:test';
import { incomeLines, incomesOfYear } from '../public/js/incomes.js';
import { closingOf } from '../server/closing.js';
import { dummyStore } from './helpers/dummy.js';

const salary = (change) => ({ id: 'a', memberId: 'm', kind: 'salary', name: '', amount: 1000, once: false, from: '2030-02', to: null, ...change });
const members = [{ id: 'm', name: 'Ana', endedOn: null }];

test('a new amount ends the one before it, and what is received once is added to its month', () => {
  const incomes = [salary({ id: 'b', amount: 1100, from: '2031-01' }), salary(), salary({ id: 'c', kind: 'christmasBonus', amount: 900, once: true, from: '2030-11' }), salary({ id: 'd', amount: 50, once: true, from: '2030-03' })];
  assert.deepEqual(incomeLines(incomes).find(({ kind }) => kind === 'salary').items.map(({ from, to }) => [from, to]), [['2030-02', '2030-12'], ['2030-03', '2030-03'], ['2031-01', null]]);
  const [first, second] = incomesOfYear(2030, incomes, members);
  assert.deepEqual(first.values, [null, 1000, 1050, ...Array(9).fill(1000)]);
  assert.deepEqual([second.kind, second.values[10], second.values[11]], ['christmasBonus', 900, null]);
  assert.deepEqual(incomesOfYear(2031, incomes, members).map(({ values }) => values), [Array(12).fill(1100)]);
  assert.deepEqual(incomesOfYear(2029, incomes, members), []);
});

test('incomes with another name are apart, and stop when they end or the member leaves', () => {
  const incomes = [salary({ to: '2030-04' }), salary({ id: 'b', name: 'Extra', amount: 10 })];
  const left = [{ ...members[0], endedOn: '2030-06-15' }];
  assert.deepEqual(incomesOfYear(2030, incomes, left).map(({ values }) => values.map((value) => value ?? 0).join()), ['0,1000,1000,1000,0,0,0,0,0,0,0,0', '0,10,10,10,10,10,0,0,0,0,0,0']);
});

test('each frequent client has a line, and the occasional green receipts are together', () => {
  const receipt = (change) => salary({ kind: 'freelance', name: 'Loja', amount: 100, ...change });
  const incomes = [receipt(), receipt({ id: 'b', once: true, from: '2030-05', amount: 40 }), receipt({ id: 'c', name: 'Outra', once: true, from: '2030-05', amount: 30 }), receipt({ id: 'd', name: '', once: true, from: '2030-07', amount: 20 })];
  const [frequent, occasional, ...others] = incomesOfYear(2030, incomes, members);
  assert.deepEqual([frequent.name, frequent.values[4], occasional.name, occasional.occasional, occasional.values[4], occasional.values[6], others.length], ['Loja', 100, '', true, 70, 20, 0]);
});

test('incomes are checked, kept and removed', async () => {
  const { store } = await dummyStore();
  const { id: memberId } = await store.addMember({ name: 'Ana' });
  const add = (values) => store.addHouseholdItem('incomes', { memberId, kind: 'salary', name: '', amount: 1000, once: false, from: '2030-02', to: null, ...values });
  const income = await add({ name: ' Loja ' });
  assert.deepEqual(income, { id: income.id, memberId, kind: 'salary', name: 'Loja', amount: 1000, once: false, from: '2030-02', to: null });
  for (const [values, code] of [
    [{ name: 'loja' }, 'duplicateIncome'], [{ memberId: 'x' }, 'memberNotFound'], [{ kind: 'x' }, 'invalidRequest'], [{ once: 'no' }, 'invalidRequest'],
    [{ amount: 0 }, 'invalidAmount'], [{ amount: null }, 'invalidAmount'], [{ from: '2030-13' }, 'invalidMonth'], [{ from: null }, 'invalidMonth'], [{ to: '2030-01' }, 'invalidPeriod'],
  ]) await assert.rejects(add(values), { code });
  assert.equal((await add({ kind: 'bonus', once: true, to: '2030-05' })).to, null);
  await store.updateHouseholdItem('incomes', income.id, { ...income, amount: 1200 });
  await assert.rejects(store.removeMember(memberId), { code: 'memberHasIncomes' });
  assert.deepEqual((await store.getHousehold()).incomes.map(({ amount }) => amount), [1200, 1000]);
  await store.updateMember(memberId, { name: 'Ana', endReason: 'other', endedOn: '2031-05-10' });
  await assert.rejects(add({ from: '2031-06' }), { code: 'memberLeft' });
  await store.removeHouseholdItem('incomes', income.id);
  assert.equal((await store.getHousehold()).incomes.length, 1);
});

test('a closed year keeps what was received then', () => {
  const closing = closingOf(2030, { config: { members, owners: {} }, household: { houses: [], contracts: [], amounts: [], cars: [], incomes: [salary()] }, readings: [], tariffs: {}, refuels: [] });
  assert.equal(closing.incomes.length, 1);
});
