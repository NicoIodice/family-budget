import assert from 'node:assert/strict';
import { test } from 'node:test';
import { average, defaultYear, forMember, monthlyTotals, sum, summarise } from '../public/js/budget.js';
import { axisTicks } from '../public/js/chart.js';
import { dummyYear } from './helpers/dummy.js';

const line = (...start) => ({ values: [...start, ...Array(12 - start.length).fill(null)] });

test('sum and average ignore empty months but count zeros', () => {
  assert.equal(sum([10, null, 0.1, 0.2]), 10.3);
  assert.equal(average([10, null, 0]), 5);
  assert.equal(average([null, null]), null);
});

test('a month without values stays empty', () => {
  assert.deepEqual(monthlyTotals([line(1, 2), line(3)]).slice(0, 3), [4, 2, null]);
});

test('available money is revenues minus expenses, and can be negative', () => {
  const summary = summarise(dummyYear(2030));
  assert.equal(summary.revenues[0], 1500);
  assert.equal(summary.expenses[0], 950);
  assert.equal(summary.available[0], 550);
  assert.equal(summary.available[3], -455);
});

test('available money is empty when revenues or expenses are missing', () => {
  const { available } = summarise({ revenues: [line(10, 10)], expenses: [line(4)] });
  assert.deepEqual(available.slice(0, 3), [6, null, null]);
});

test('a member only gets the lines assigned to them', () => {
  const own = forMember(dummyYear(2030), { 'revenues:vencimento-ana': 'a', 'expenses:casa': 'b' }, 'a');
  assert.deepEqual(own.revenues.map((item) => item.id), ['vencimento-ana']);
  assert.deepEqual(own.expenses, []);
});

test('the default year is the current one or the closest with data', () => {
  assert.equal(defaultYear([2029, 2030, 2031], 2030), 2030);
  assert.equal(defaultYear([2028, 2029, 2031], 2030), 2029);
  assert.equal(defaultYear([2031, 2032], 2030), 2031);
  assert.equal(defaultYear([], 2030), null);
});

test('chart axis covers the data and includes zero', () => {
  for (const values of [[120, 2600], [-700, 1300], [-50, -10], [0], []]) {
    const ticks = axisTicks(values);
    assert.ok(ticks.includes(0));
    assert.ok(ticks[0] <= Math.min(0, ...values) && ticks.at(-1) >= Math.max(0, ...values));
  }
});
