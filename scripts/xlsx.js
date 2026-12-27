import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import { JSDOM } from 'jsdom';

const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
const text = (node) => all(node, 't')
  .filter((item) => item.parentNode.localName !== 'rPh')
  .map((item) => item.textContent)
  .join('');

/**
 * Reads the values of one sheet as a Map such as { "B8" => "Receitas", "C8" => 100 }.
 * Formulas give the result that Excel last saved; errors and empty cells are left out.
 */
export async function readSheet(file, sheetName) {
  const files = unzipSync(await readFile(file), {
    filter: ({ name }) => /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name),
  });
  const { DOMParser } = new JSDOM('').window;
  const parse = (name) => new DOMParser().parseFromString(strFromU8(files[name]), 'text/xml');

  const sheet = all(parse('xl/workbook.xml'), 'sheet').find((item) => item.getAttribute('name') === sheetName);
  if (!sheet) throw new Error(`${file}: sheet "${sheetName}" not found`);
  const relation = all(parse('xl/_rels/workbook.xml.rels'), 'Relationship')
    .find((item) => item.getAttribute('Id') === sheet.getAttribute('r:id'));
  const target = relation.getAttribute('Target').replace(/^\/?(xl\/)?/, 'xl/');
  const shared = files['xl/sharedStrings.xml'] ? all(parse('xl/sharedStrings.xml'), 'si').map(text) : [];

  const cells = new Map();
  for (const cell of all(parse(target), 'c')) {
    const type = cell.getAttribute('t') ?? 'n';
    const value = all(cell, 'v')[0]?.textContent;
    let result;
    if (type === 'inlineStr') result = text(cell);
    else if (value === undefined || type === 'e') continue;
    else if (type === 's') result = shared[Number(value)];
    else result = type === 'n' ? Number(value) : value;
    cells.set(cell.getAttribute('r'), result);
  }
  return cells;
}
