import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MONTHS } from '../public/js/budget.js';
import { findSalaries, readWorkbook, slug } from '../scripts/excel.js';
import { dummyWorkbook } from './helpers/dummy.js';

function sheet(rows) {
  const cells = {};
  for (const [row, name, values, total] of rows) {
    cells[`B${row}`] = name;
    values.forEach((value, index) => {
      if (value !== null) cells[`${'CDEFGHIJKLMN'[index]}${row}`] = value;
    });
    if (total !== undefined) cells[`O${row}`] = total;
  }
  return cells;
}

async function load(rows, name = 'Orçamento Familiar') {
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'family-budget-')), 'dummy.xlsx');
  await writeFile(file, dummyWorkbook(name, sheet(rows)));
  return readWorkbook(file, 2030);
}

const every = (value) => Array(12).fill(value);
const rows = ({ water = every(10), waterTotal = 120 } = {}) => [
  [7, 'Resumo', MONTHS],
  [8, 'Receitas', every(100), 1200],
  [9, 'Despesas', every(10), waterTotal],
  [12, 'Tipo de Receita', MONTHS],
  [13, 'Vencimento Ana', every(100)],
  [18, 'Despesas', MONTHS],
  [19, 'Água', water],
  [39, '', every(20)],
];

test('reads the tables and finds the people', async () => {
  const { data, warnings } = await load(rows());
  assert.deepEqual(warnings, []);
  assert.deepEqual(data.revenues, [{ id: 'vencimento-ana', name: 'Vencimento Ana', values: every(100) }]);
  assert.deepEqual(data.expenses, [{ id: 'agua', name: 'Água', values: every(10) }]);
  assert.deepEqual(findSalaries(data), [{ name: 'Ana', line: 'revenues:vencimento-ana' }]);
});

test('numbers stored as text are fixed or left empty, always with a warning', async () => {
  const { data, warnings } = await load(rows({ water: ['12,34', '11-45', null, ...Array(9).fill(10)], waterTotal: 90 }));
  assert.deepEqual(data.expenses[0].values.slice(0, 4), [12.34, null, null, 10]);
  assert.equal(warnings.length, 3);
  assert.match(warnings[2], /Excel total is 90.00, the imported total is 102.34/);
});

test('a total that does not match Excel is reported', async () => {
  const { warnings } = await load(rows({ waterTotal: 500 }));
  assert.equal(warnings.length, 1);
});

test('a workbook without the overview sheet is refused', async () => {
  await assert.rejects(load(rows(), 'Other'), /not found/);
});

test('line ids are stable', () => {
  assert.equal(slug('Combustível (GPL+Gasolina)'), 'combustivel-gpl-gasolina');
  assert.equal(slug('VODAFONE'), slug('Vodafone'));
});
