import { MONTHS, sum, summarise } from '../public/js/budget.js';
import { readSheet } from './xlsx.js';

const SHEET = 'Orçamento Familiar';
const MONTH_COLUMNS = [...'CDEFGHIJKLMN'];
const LAST_ROW = 60;

// Lines that were renamed over the years but mean the same.
const SAME_LINE = { 'edp-luz-luz-gas': 'luz-gas' };

export function slug(text) {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Converts a cell to a number. Text such as "12,34" is accepted, with a warning. */
function toNumber(content, where, warnings) {
  if (content === undefined || content === '') return null;
  if (typeof content === 'number') return Math.round(content * 100) / 100;
  if (/^-?\d+([.,]\d+)?$/.test(String(content).trim())) {
    warnings.push(`${where}: "${content}" is stored as text, so Excel left it out of its totals. Imported as a number.`);
    return Number(String(content).trim().replace(',', '.'));
  }
  warnings.push(`${where}: "${content}" is not a number. Left empty.`);
  return null;
}

/** Reads the overview sheet of one workbook. */
export async function readWorkbook(file, year) {
  const cells = await readSheet(file, SHEET);
  const label = (row) => String(cells.get(`B${row}`) ?? '').trim();
  const headerRow = (title) => {
    for (let row = 1; row <= LAST_ROW; row += 1) {
      if (label(row) === title && cells.get(`C${row}`) === 'JAN') return row;
    }
    throw new Error(`${file}: table "${title}" not found`);
  };

  const warnings = [];
  const readTable = (title) => {
    const lines = [];
    for (let row = headerRow(title) + 1; label(row); row += 1) {
      const name = label(row);
      const id = SAME_LINE[slug(name)] ?? slug(name);
      const values = MONTHS.map((month, index) =>
        toNumber(cells.get(`${MONTH_COLUMNS[index]}${row}`), `${year} ${name} ${month}`, warnings));
      lines.push({ id, name, values });
    }
    return lines;
  };

  const data = {
    schemaVersion: 1,
    year,
    revenues: readTable('Tipo de Receita'),
    expenses: readTable('Despesas'),
  };

  // Compare with the totals Excel shows, so that a wrong import never goes unnoticed.
  const summary = summarise(data);
  const first = headerRow('Resumo') + 1;
  [['Receitas', summary.revenues], ['Despesas', summary.expenses]].forEach(([title, values], index) => {
    const excel = Number(cells.get(`O${first + index}`));
    const imported = sum(values);
    // Every imported value is rounded to cents, so allow for that.
    if (!(Math.abs(excel - imported) < 0.5)) {
      warnings.push(`${year} ${title}: the Excel total is ${excel.toFixed(2)}, the imported total is ${imported.toFixed(2)}.`);
    }
  });
  return { data, warnings };
}

/** Finds people through lines such as "Vencimento Ana". */
export function findSalaries(data) {
  return data.revenues.flatMap((line) => {
    const match = /^Vencimento\s+(.+)$/i.exec(line.name);
    return match ? [{ name: match[1], line: `revenues:${line.id}` }] : [];
  });
}
